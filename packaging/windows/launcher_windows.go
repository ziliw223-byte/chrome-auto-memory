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

var packageVersion string // Supplied by build.py from the embedded application commit.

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

func existingMenu(root string) string {
	installed, err := os.ReadFile(filepath.Join(root, "VERSION"))
	if err == nil && packageVersion != "" && string(bytes.TrimSpace(installed)) == packageVersion {
		return "工作台已在运行。\n\n是：打开网页\n否：退出工作台\n取消：保持运行"
	}
	return "已运行的工作台与这个 EXE 的版本不同或版本尚未确认。\n\n是：打开当前运行的工作台网页\n否：退出当前工作台（退出后再次双击这个 EXE 即可切换）\n取消：保持运行"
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
	existing := lastErr == syscall.Errno(183)
	eventName, _ := syscall.UTF16PtrFromString("Local\\YifenWorkbench-StopV2")
	event, _, eventErr := kernel.NewProc("CreateEventW").Call(0, 1, 0, uintptr(unsafe.Pointer(eventName)))
	if event == 0 {
		return eventErr
	}
	defer syscall.CloseHandle(syscall.Handle(event))
	if existing {
		switch message(existingMenu(root), 0x23) {
		case 6:
			if !waitReady(3*time.Second, 0) {
				return errors.New("已有工作台未通过新版授权协议检查，请先退出旧版")
			}
			return openPage()
		case 7:
			if message("确认停止本机工作台？请先完成正在运行的任务。", 0x124) == 6 {
				ok, _, e := kernel.NewProc("SetEvent").Call(event)
				if ok == 0 {
					return e
				}
			}
		}
		return nil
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
	os.Setenv("YIFEN_EDITION", "windows-customer")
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
	stopDir, err := os.MkdirTemp("", "YifenWorkbench-stop-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stopDir)
	stopFile := filepath.Join(stopDir, "requested")
	if err := os.Setenv("YIFEN_DESKTOP_STOP_FILE", stopFile); err != nil {
		return err
	}
	panel, err := start("runner/panel/panel.mjs", "19223")
	if err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- panel.Wait() }()
	defer panel.Process.Kill()
	if !waitReady(25*time.Second, panel.Process.Pid) {
		return errors.New("Panel 在启动期限内没有响应，请查看日志中的首个错误")
	}
	fmt.Println(time.Now().Format(time.RFC3339), "Panel 已就绪，打开书单出参")
	if err := openPage(); err != nil {
		return err
	}
	for {
		select {
		case err := <-done:
			return fmt.Errorf("Panel 已退出（%v），请查看启动日志", err)
		default:
		}
		if request, readErr := os.ReadFile(stopFile); readErr == nil && (string(request) == "idle" || string(request) == "busy") {
			// Give the local HTTP acknowledgement time to reach the requesting tab.
			time.Sleep(300 * time.Millisecond)
			if string(request) == "busy" {
				kill := exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "taskkill.exe"), "/PID", fmt.Sprint(panel.Process.Pid), "/T", "/F")
				kill.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
				if err := kill.Run(); err != nil {
					fmt.Fprintln(os.Stderr, "退出时结束任务树：", err)
				}
			}
			fmt.Println(time.Now().Format(time.RFC3339), "用户从网页退出工作台")
			return nil
		}
		status, err := syscall.WaitForSingleObject(syscall.Handle(event), 500)
		if err != nil {
			return err
		}
		if status == syscall.WAIT_OBJECT_0 {
			fmt.Println(time.Now().Format(time.RFC3339), "用户确认退出工作台")
			return nil
		}
	}
}

func waitReady(timeout time.Duration, pid int) bool {
	client := http.Client{Timeout: time.Second}
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		resp, err := client.Get(homeURL + "/api/ping")
		if err == nil {
			var v struct {
				Ok              bool
				Port            int
				Build           string
				DesktopProtocol int
				Pid             int
			}
			decodeErr := json.NewDecoder(resp.Body).Decode(&v)
			resp.Body.Close()
			if resp.StatusCode == 200 && decodeErr == nil && v.Ok && v.Port == 19223 && v.Build != "" && v.DesktopProtocol == 1 && (pid == 0 || v.Pid == pid) {
				return true
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return false
}

func openPage() error {
	url, _ := syscall.UTF16PtrFromString(homeURL + "/atelier/customer-showcase.html")
	result, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(0, 0, uintptr(unsafe.Pointer(url)), 0, 0, 1)
	if result <= 32 {
		return errors.New("无法打开默认浏览器，请检查 Windows 默认浏览器设置")
	}
	return nil
}

func message(text string, flags uintptr) uintptr {
	title, _ := syscall.UTF16PtrFromString("跑书工作台")
	body, _ := syscall.UTF16PtrFromString(text)
	choice, _, _ := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), flags)
	return choice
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
		fmt.Fprintln(os.Stderr, time.Now().Format(time.RFC3339), err)
		message(err.Error()+"\n日志："+logPath, 0x10)
		os.Exit(1)
	}
}
