using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class LoginWorkspace : Form {
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr child);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h,int index,int value);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr z,int x,int y,int w,int height,uint flags);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder name,int size);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    class Tab { public int Pid,Style; public IntPtr Window; public TabPage Page; }
    readonly TabControl tabs = new TabControl();
    readonly Dictionary<int,Tab> children = new Dictionary<int,Tab>();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Dictionary<int,string> pending = new Dictionary<int,string>();
    readonly Dictionary<int,DateTime> deadlines = new Dictionary<int,DateTime>();
    bool owned(Tab t) {
        uint pid; GetWindowThreadProcessId(t.Window,out pid);
        return IsWindow(t.Window) && pid==(uint)t.Pid && GetParent(t.Window)==t.Page.Handle;
    }
    void Fit(Tab t) {
        if(owned(t)) SetWindowPos(t.Window,IntPtr.Zero,0,0,t.Page.ClientSize.Width,t.Page.ClientSize.Height,0x34);
    }
    void Detach(Tab t) {
        if(!owned(t)) return;
        SetParent(t.Window,IntPtr.Zero); SetWindowLong(t.Window,-16,t.Style);
        SetWindowPos(t.Window,IntPtr.Zero,50,50,1100,760,0x34); ShowWindow(t.Window,6);
    }
    void SelectTab(Tab t) {
        tabs.SelectedTab=t.Page; if(WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
        // PowerShell starts with SW_HIDE so its console does not flash.
        // Restore the actual host HWND even when WinForms considers it visible.
        ShowWindow(Handle,9);
        Fit(t); Activate(); SetForegroundWindow(Handle);
    }
    void Attach(int pid,string label) {
        Tab existing;
        if(children.TryGetValue(pid,out existing) && owned(existing)){SelectTab(existing); return;}
        pending[pid]=label; deadlines[pid]=DateTime.UtcNow.AddSeconds(15);
    }
    void Tick() {
        foreach(var t in new List<Tab>(children.Values)) if(!owned(t)) {
            children.Remove(t.Pid); tabs.TabPages.Remove(t.Page); t.Page.Dispose();
        }
        foreach(int pid in new List<int>(pending.Keys)){
            if(DateTime.UtcNow>deadlines[pid]){pending.Remove(pid);deadlines.Remove(pid);continue;}
            IntPtr h;
            try {using(var p=Process.GetProcessById(pid)){
                if(!p.ProcessName.Equals("chrome",StringComparison.OrdinalIgnoreCase))continue;
                h=p.MainWindowHandle;
            }} catch(ArgumentException){pending.Remove(pid);deadlines.Remove(pid);continue;}
            var name=new StringBuilder(80); GetClassName(h,name,80);
            if(h==IntPtr.Zero || !name.ToString().StartsWith("Chrome_WidgetWin_"))continue;
            var t=new Tab{Pid=pid,Window=h,Page=new TabPage(pending[pid]),Style=GetWindowLong(h,-16)};
            tabs.TabPages.Add(t.Page); tabs.SelectedTab=t.Page;
            ShowWindow(h,9);
            SetWindowLong(h,-16,(t.Style & ~unchecked((int)0x80cf0000)) | 0x40000000);
            SetParent(h,t.Page.Handle);
            if(!owned(t)){SetWindowLong(h,-16,t.Style);tabs.TabPages.Remove(t.Page);t.Page.Dispose();continue;}
            pending.Remove(pid);deadlines.Remove(pid);children[pid]=t;
            t.Page.Resize+=delegate {Fit(t);}; SelectTab(t);
        }
    }
    public static void Run(string title){
        Application.EnableVisualStyles(); Application.Run(new LoginWorkspace(title));
    }
    LoginWorkspace(string title){
        Text=title; ClientSize=new Size(1200,820); tabs.Dock=DockStyle.Fill; Controls.Add(tabs);
        timer.Interval=300;timer.Tick+=delegate {Tick();};
        FormClosing+=delegate {timer.Stop();foreach(var t in children.Values)Detach(t);};
        Shown+=delegate {
            timer.Start();
            var input=new Thread(delegate(){
                try {
                    string line;
                    while((line=Console.ReadLine())!=null){
                        string[] pair=line.Split(' ');int pid;
                        if(pair.Length!=2 || !int.TryParse(pair[0],out pid))continue;
                        string label=Encoding.UTF8.GetString(Convert.FromBase64String(pair[1]));
                        BeginInvoke((Action)(()=>Attach(pid,label)));
                    }
                    BeginInvoke((Action)Close);
                }catch(InvalidOperationException){}
            });
            input.IsBackground=true;input.Start();
        };
    }
}
