// Double-click launcher for the Windows x64 preview.
package main

import (
	"archive/zip"

	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

//go:embed payload.zip
var payload []byte

const homeURL = "http://127.0.0.1:19223"

var kernel = syscall.NewLazyDLL("kernel32.dll")

func install(root string) error {
	archive, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		return err
	}
	for _, file := range archive.File {
		rel := filepath.FromSlash(file.Name)
		if !filepath.IsLocal(rel) {
			return errors.New("无效的资源路径")
		}
		dest := filepath.Join(root, rel)
		if err = os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
			return err
		}
		in, err := file.Open()
		if err != nil {
			return err
		}
		tmp, err := os.CreateTemp(filepath.Dir(dest), ".install-")
		if err != nil {
			in.Close()
			return err
		}
		_, err = io.Copy(tmp, in)
		in.Close()
		closeErr := tmp.Close()
		if err == nil {
			err = closeErr
		}
		if err == nil {
			err = os.Rename(tmp.Name(), dest)
		}
		if err != nil {
			os.Remove(tmp.Name())
			return err
		}
	}
	return nil
}

func run() error {
	local := os.Getenv("LOCALAPPDATA")
	if local == "" {
		return errors.New("缺少 LOCALAPPDATA")
	}
	root := filepath.Join(local, "YifenWorkbench")
	name, _ := syscall.UTF16PtrFromString("Local\\YifenWorkbench-Preview")
	h, _, lastErr := kernel.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return lastErr
	}
	defer syscall.CloseHandle(syscall.Handle(h))
	if lastErr == syscall.Errno(183) {
		return openPage()
	}
	for _, port := range []string{"19223", "16379"} {
		l, err := net.Listen("tcp4", "127.0.0.1:"+port)
		if err != nil {
			return fmt.Errorf("端口 %s 被占用：%w", port, err)
		}
		l.Close()
	}
	fmt.Println("正在准备跑书工作台…")
	if err := install(root); err != nil {
		return err
	}
	if err := os.Chdir(root); err != nil {
		return err
	}
	if err := os.MkdirAll("runner/tmp", 0700); err != nil {
		return err
	}
	machine, err := os.OpenFile("runner/machine.json", os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err == nil {
		_, err = machine.WriteString(`{"schemaVersion":1,"role":"customer","accounts":["A"],"panelBind":"127.0.0.1","pages":["jz1","l4"]}`)
		machine.Close()
	}
	if err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	node := filepath.Join(root, "runtime", "node.exe")
	os.Setenv("PATH", filepath.Dir(node)+";"+os.Getenv("PATH"))
	os.Setenv("YIFEN_DESKTOP", "1")
	os.Setenv("PANEL_BIND", "127.0.0.1")
	os.Setenv("L1_REDIS_PORT", "16379")
	os.Setenv("L1_PROBE_ALLOW", "1")
	if os.Getenv("CHROME_BIN") == "" {
		for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), local} {
			chrome := filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe")
			if _, err := os.Stat(chrome); err == nil {
				os.Setenv("CHROME_BIN", chrome)
				break
			}
		}
	}
	if os.Getenv("CHROME_BIN") == "" {
		fmt.Println("未找到 Google Chrome；请先安装 Chrome 再测试平台登录。")
	}
	if _, err := os.Stat("runner/account.json"); errors.Is(err, os.ErrNotExist) {
		fmt.Println("首次使用：请用本机业务参数初始化客户档案。")
		cmd := exec.Command(node, "runner/setup-params.mjs", "--gen")
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			return err
		}
	}
	start := func(file string, args ...string) (*exec.Cmd, error) {
		cmd := exec.Command(node, append([]string{file}, args...)...)
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		return cmd, cmd.Start()
	}
	redis, err := start("runner/l1-redis-lite.mjs")
	if err != nil {
		return err
	}
	defer func() { redis.Process.Kill(); redis.Wait() }()
	ready := false
	for i := 0; i < 50; i++ {
		conn, e := net.DialTimeout("tcp4", "127.0.0.1:16379", 150*time.Millisecond)
		if e == nil {
			conn.Close()
			ready = true
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if !ready {
		return errors.New("登录状态服务未就绪")
	}
	panel, err := start("runner/panel/panel.mjs", "19223")
	if err != nil {
		return err
	}
	defer func() { panel.Process.Kill(); panel.Wait() }()
	client := http.Client{Timeout: time.Second}
	for i := 0; i < 100; i++ {
		resp, e := client.Get(homeURL + "/api/ping")
		if e == nil {
			var v struct {
				Ok    bool
				Port  int
				Build string
			}
			json.NewDecoder(resp.Body).Decode(&v)
			resp.Body.Close()
			if v.Ok && v.Port == 19223 && v.Build != "" {
				if err := openPage(); err != nil {
					return err
				}
				message("跑书工作台正在运行。请在浏览器中操作。\n\n任务完成后，点击“确定”退出工作台。", 0x40)
				return nil
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("工作台启动失败，请将本窗口的错误信息反馈给开发者")
}

func openPage() error {
	url, _ := syscall.UTF16PtrFromString(homeURL + "/jz1.html")
	result, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(0, 0, uintptr(unsafe.Pointer(url)), 0, 0, 1)
	if result <= 32 {
		return errors.New("无法打开默认浏览器，请检查 Windows 默认浏览器设置")
	}
	return nil
}

func message(text string, flags uintptr) {
	title, _ := syscall.UTF16PtrFromString("跑书工作台")
	body, _ := syscall.UTF16PtrFromString(text)
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), flags)
}

func main() {
	root := filepath.Join(os.Getenv("LOCALAPPDATA"), "YifenWorkbench")
	logPath := filepath.Join(root, "launcher.log")
	var log *os.File
	if os.MkdirAll(root, 0700) == nil {
		log, _ = os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	}
	if log != nil {
		defer log.Close()
		os.Stdout = log
		os.Stderr = log
	}
	if err := run(); err != nil {
		message(err.Error()+"\n日志："+logPath, 0x10)
		os.Exit(1)
	}
}
