// Double-click launcher for the Windows x64 preview.
package main

import (
	"archive/zip"
	"bufio"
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
		return errors.New("工作台已打开，请切换到原窗口")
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
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil {
			return err
		}
	}
	fmt.Println("1  打开工作台    2  填写本机业务参数    3  打开本机配置目录")
	fmt.Println("按回车使用选项 1：")
	input := bufio.NewScanner(os.Stdin)
	input.Scan()
	switch input.Text() {
	case "2":
		cmd := exec.Command(node, "runner/setup-params.mjs", "--fill")
		cmd.Stdin = os.Stdin
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		return cmd.Run()
	case "3":
		return exec.Command("explorer.exe", filepath.Join(root, "runner")).Start()
	}
	start := func(file string, args ...string) (*exec.Cmd, error) {
		cmd := exec.Command(node, append([]string{file}, args...)...)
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
				fmt.Println("工作台已就绪：" + homeURL + "/jz1.html")
				exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", homeURL+"/jz1.html").Run()
				fmt.Println("使用期间请保留此窗口，完成后按回车退出。")
				input.Scan()
				return nil
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	return errors.New("工作台启动失败，请将本窗口的错误信息反馈给开发者")
}

func main() {
	kernel.NewProc("SetConsoleOutputCP").Call(65001)
	kernel.NewProc("SetConsoleCP").Call(65001)
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		fmt.Println("按回车退出")
		bufio.NewReader(os.Stdin).ReadString('\n')
		os.Exit(1)
	}
}
