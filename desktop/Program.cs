// AgentFindings の画面を、専用の窓（WebView2）で開く。
//
// ブラウザで開くと、入っている拡張機能が画面の中身（コードの行やパス）を読める。
// この窓は拡張機能を入れず、普段のブラウザとは別のプロファイルで動き、開いた場所の外へは
// 移らず、外へ通信しない。
//
//   AgentFindingsWindow <page.html | http://127.0.0.1:PORT/> [--title T] [--editor-scheme S]...
//   AgentFindingsWindow <page.html> --check <出力フォルダ> [--wait ms]
//       開いて各タブの写真を撮り、エラー・止めた通信・止めた移動を report.json に書いて閉じる。
//       何かあれば終了コード 1、開けなければ 2。

using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AgentFindingsWindow;

internal sealed class Options
{
    public Uri Target = null!;
    public string Title = "AgentFindings";
    public string? CheckDir;
    public int WaitMs = 1500;
    public bool DevTools;
    public HashSet<string> EditorSchemes = new(StringComparer.OrdinalIgnoreCase) { "vscode" };

    public static Options Parse(string[] args)
    {
        var o = new Options();
        string? target = null;
        for (var i = 0; i < args.Length; i++)
        {
            var a = args[i];
            string Next() => i + 1 < args.Length ? args[++i] : throw new ArgumentException($"{a} の値が無い");
            switch (a)
            {
                case "--title": o.Title = Next(); break;
                case "--check": o.CheckDir = Path.GetFullPath(Next()); break;
                case "--wait": o.WaitMs = int.Parse(Next()); break;
                case "--devtools": o.DevTools = true; break;
                case "--editor-scheme": o.EditorSchemes.Add(Next()); break;
                case "--no-editor": o.EditorSchemes.Clear(); break;
                default:
                    if (a.StartsWith('-')) throw new ArgumentException($"知らない引数: {a}");
                    if (target != null) throw new ArgumentException("開くものは 1 つだけ渡す");
                    target = a;
                    break;
            }
        }
        if (target == null) throw new ArgumentException("開く HTML か http://127.0.0.1:PORT/ を渡す");
        o.Target = ToTarget(target);
        return o;
    }

    // 開けるのは手元の HTML ファイルか、この PC の上のサーバー（127.0.0.1 / localhost）だけ
    static Uri ToTarget(string s)
    {
        if (Uri.TryCreate(s, UriKind.Absolute, out var u) && (u.Scheme == "http" || u.Scheme == "https"))
        {
            if (u.Host != "127.0.0.1" && u.Host != "localhost") throw new ArgumentException($"この PC の上のサーバーだけを開く: {s}");
            return u;
        }
        var path = Path.GetFullPath(s);
        if (!File.Exists(path)) throw new ArgumentException($"ファイルが無い: {path}");
        return new Uri(path);
    }
}

internal sealed class Guard
{
    readonly Uri _target;
    readonly HashSet<string> _editorSchemes;
    public readonly List<string> BlockedRequests = new();
    public readonly List<string> BlockedNavigations = new();

    public Guard(Uri target, HashSet<string> editorSchemes)
    {
        _target = target;
        _editorSchemes = editorSchemes;
    }

    bool Live => _target.Scheme is "http" or "https";

    // 通信を許すのは、live のときの同じサーバーだけ
    public bool RequestAllowed(Uri u) =>
        Live && u.Scheme == _target.Scheme && u.Host == _target.Host && u.Port == _target.Port;

    public enum Nav { Allow, Editor, Block }

    public Nav Navigation(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return Nav.Block;
        if (u.Scheme == "about" && uri == "about:blank") return Nav.Allow;
        // 画面が自分で作った書き出し用のデータ（Blob）
        if (u.Scheme == "blob") return Nav.Allow;
        if (_editorSchemes.Contains(u.Scheme)) return Nav.Editor;
        if (Live) return RequestAllowed(u) && u.AbsolutePath == _target.AbsolutePath ? Nav.Allow : Nav.Block;
        if (u.IsFile && string.Equals(Path.GetFullPath(u.LocalPath), Path.GetFullPath(_target.LocalPath), StringComparison.OrdinalIgnoreCase)) return Nav.Allow;
        return Nav.Block;
    }
}

internal sealed class MainForm : Form
{
    readonly Options _opt;
    readonly WebView2 _view = new() { Dock = DockStyle.Fill };
    readonly Guard _guard;
    readonly List<string> _errors = new();
    CoreWebView2Environment? _env;
    bool _loaded;
    // 開いている窓（別の窓も）。表示の拡大はすべての窓にそろえる
    static readonly List<MainForm> Open = new();
    // 画面が開いた別の窓（ビューだけの窓）のとき、その頼み。元の窓と同じ決まり（Guard）で動く
    readonly CoreWebView2NewWindowRequestedEventArgs? _request;
    readonly CoreWebView2Deferral? _deferral;

    public int ExitCode { get; private set; }

    public MainForm(Options opt) : this(opt, null, null, null, null) { }

    MainForm(Options opt, Guard? guard, CoreWebView2Environment? env, CoreWebView2NewWindowRequestedEventArgs? request, CoreWebView2Deferral? deferral)
    {
        _opt = opt;
        _guard = guard ?? new Guard(opt.Target, opt.EditorSchemes);
        _env = env;
        _request = request;
        _deferral = deferral;
        Text = opt.Title;
        Icon = AppIcon.Value;
        Width = 1440;
        Height = 920;
        StartPosition = FormStartPosition.CenterScreen;
        if (opt.CheckDir != null) ShowInTaskbar = false;
        Controls.Add(_view);
        Load += async (_, _) => await StartAsync();
        // VS Code と同じく、Windows の題名の帯を外し、画面の上の帯を題名の帯にする（撮影の --check は標準の帯のまま）
        if (Frameless)
        {
            HandleCreated += (_, _) => SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            Resize += (_, _) => OnFrameResize();
        }
    }

    // ---- 表示の拡大（VS Code と同じ Ctrl + + / - / 0）。画面の解像度と拡大率に合わせて、文字の大きさを人が選ぶ
    // ページの中の文字の大きさを変えるのでなく WebView2 の倍率で変えるので、図のドラッグやコードの位置の計算はずれない。
    // ブラウザの操作のキーは切っているので（AreBrowserAcceleratorKeysEnabled）、この窓で受けて倍率を変える。

    static readonly double[] ZoomSteps = { 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5 };

    // データの置き場所（倍率と、この窓のプロファイル。並びなどの設定もプロファイルの中にある）
    static string AppDataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentFindings");

    static string ZoomFile => Path.Combine(AppDataDir, "zoom.txt");

    static double SavedZoom()
    {
        try
        {
            if (File.Exists(ZoomFile) && double.TryParse(File.ReadAllText(ZoomFile).Trim(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var z) && z >= 0.5 && z <= 3) return z;
        }
        catch (IOException) { }
        return 1.0;
    }

    static void SetZoomAll(double z)
    {
        z = Math.Clamp(z, 0.5, 3.0);
        foreach (var f in Open) if (f._view.CoreWebView2 != null && Math.Abs(f._view.ZoomFactor - z) > 0.001) f._view.ZoomFactor = z;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ZoomFile)!);
            File.WriteAllText(ZoomFile, z.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        catch (IOException) { }
    }

    // WebView2 は、Ctrl などのキーをこの窓の ProcessCmdKey にも渡す
    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        var k = keyData & ~Keys.Shift; // 日本語の配列では + は Shift + ; のキー
        var cur = _view.CoreWebView2 != null ? _view.ZoomFactor : 1.0;
        if (k == (Keys.Control | Keys.Oemplus) || k == (Keys.Control | Keys.Add))
        {
            SetZoomAll(ZoomSteps.FirstOrDefault(z => z > cur + 0.001, ZoomSteps[^1]));
            return true;
        }
        if (k == (Keys.Control | Keys.OemMinus) || k == (Keys.Control | Keys.Subtract))
        {
            SetZoomAll(ZoomSteps.LastOrDefault(z => z < cur - 0.001, ZoomSteps[0]));
            return true;
        }
        if (k == (Keys.Control | Keys.D0) || k == (Keys.Control | Keys.NumPad0))
        {
            SetZoomAll(1.0);
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    // ---- 題名の帯を外す（VS Code と同じ形）
    // Windows の帯の分だけ窓の中を広げ、上の帯は画面が描く。左右と下の縁は Windows のまま（大きさの変更・スナップ）。
    // 上の縁は、窓の中の上に細い隙間（TopGrip）を残して、そこをつかむと上へ広げられるようにする。

    bool Frameless => _opt.CheckDir == null;
    const int TopGrip = 4;
    const int WM_NCCALCSIZE = 0x0083;
    const int WM_NCHITTEST = 0x0084;
    const int HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
    const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20;

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr hwnd);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags; }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    protected override void WndProc(ref Message m)
    {
        if (Frameless && m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            // Windows に縁を計算させ、上だけ元に戻す（帯を無くす）。最大化のときは、画面の外にはみ出す縁の分だけ下げる
            var before = System.Runtime.InteropServices.Marshal.PtrToStructure<RECT>(m.LParam);
            base.WndProc(ref m);
            var after = System.Runtime.InteropServices.Marshal.PtrToStructure<RECT>(m.LParam);
            after.Top = before.Top;
            // 最大化のときは、窓の中を画面の作業領域（タスクバーを除いた範囲）にぴったり合わせる。
            // 縁の太さから計算すると、拡大率によって上がはみ出して切れるので、画面の範囲そのものを使う
            if (IsZoomed(Handle))
            {
                var mi = new MONITORINFO { cbSize = System.Runtime.InteropServices.Marshal.SizeOf<MONITORINFO>() };
                if (GetMonitorInfo(MonitorFromWindow(Handle, 2 /* MONITOR_DEFAULTTONEAREST */), ref mi)) after = mi.rcWork;
            }
            System.Runtime.InteropServices.Marshal.StructureToPtr(after, m.LParam, false);
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
        if (Frameless && m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal)
        {
            // 窓の中の上の細い隙間は、上の縁としてつかめる
            var pt = PointToClient(new Point(unchecked((short)(long)m.LParam), unchecked((short)((long)m.LParam >> 16))));
            if (pt.Y >= 0 && pt.Y < TopGrip)
                m.Result = (IntPtr)(pt.X < TopGrip * 3 ? HTTOPLEFT : pt.X > ClientSize.Width - TopGrip * 3 ? HTTOPRIGHT : HTTOP);
        }
    }

    // 上の隙間は、最大化しても残す（画面の端に帯が詰まって見えないように。最大化中はつかめない、ただの余白）。
    // 画面には、最大化かどうかを知らせる（ボタンの形を変える）
    void OnFrameResize()
    {
        if (!Frameless) return;
        Padding = new Padding(0, TopGrip, 0, 0);
        try
        {
            _view.CoreWebView2?.PostWebMessageAsString(WindowState == FormWindowState.Maximized ? "maximized" : "restored");
        }
        catch (Exception)
        {
            // 読み込みの途中なら、あとの NavigationCompleted で知らせる
        }
    }

    // ---- 題名の帯（Windows 11 の DWM で色を決める）。標準の明るい帯が暗い画面の上で浮かないように、
    // 画面の上の帯と同じ色・同じ文字の色にする。窓の大きさ変更や端へのスナップは Windows のまま使える

    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    const int DWMWA_BORDER_COLOR = 34;
    const int DWMWA_CAPTION_COLOR = 35;
    const int DWMWA_TEXT_COLOR = 36;
    const int DWMWA_COLOR_DEFAULT = unchecked((int)0xFFFFFFFF);
    System.Windows.Forms.Timer? _captionTimer;
    string _caption = "";

    async Task SyncCaptionAsync(CoreWebView2 core)
    {
        try
        {
            const string js = "(() => { const t = document.querySelector('.top') || document.body; return getComputedStyle(t).backgroundColor + '|' + getComputedStyle(document.body).color + '|' + (document.documentElement.dataset.theme || '') + '|' + getComputedStyle(document.documentElement).getPropertyValue('--win-border').trim(); })()";
            var raw = JsonSerializer.Deserialize<string>(await core.ExecuteScriptAsync(js)) ?? "";
            if (raw == _caption || IsDisposed) return;
            _caption = raw;
            var parts = raw.Split('|');
            var dark = parts.Length > 2 && parts[2] == "light" ? 0 : 1;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
            if (TryColorRef(parts[0], out var bg))
            {
                BackColor = Color.FromArgb(bg & 0xff, (bg >> 8) & 0xff, (bg >> 16) & 0xff);
                DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref bg, sizeof(int));
            }
            // 外枠は、上の帯の色に溶かさず、見える線にする（重なった窓どうしの区切り）。画面が色をくれなければ Windows の標準の枠
            var border = parts.Length > 3 && TryColorRef(parts[3], out var bc) ? bc : DWMWA_COLOR_DEFAULT;
            DwmSetWindowAttribute(Handle, DWMWA_BORDER_COLOR, ref border, sizeof(int));
            if (parts.Length > 1 && TryColorRef(parts[1], out var fg)) DwmSetWindowAttribute(Handle, DWMWA_TEXT_COLOR, ref fg, sizeof(int));
        }
        catch (Exception)
        {
            // 古い Windows（色を決められない）や、読み込みの途中なら、標準の帯のまま
        }
    }

    // "rgb(r, g, b)" か "#rrggbb" → Windows の色（0x00BBGGRR）
    static bool TryColorRef(string css, out int colorRef)
    {
        colorRef = 0;
        var hex = System.Text.RegularExpressions.Regex.Match(css, @"^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$");
        if (hex.Success)
        {
            colorRef = Convert.ToInt32(hex.Groups[1].Value, 16) | (Convert.ToInt32(hex.Groups[2].Value, 16) << 8) | (Convert.ToInt32(hex.Groups[3].Value, 16) << 16);
            return true;
        }
        var m = System.Text.RegularExpressions.Regex.Match(css, @"rgba?\((\d+),\s*(\d+),\s*(\d+)");
        if (!m.Success) return false;
        colorRef = int.Parse(m.Groups[1].Value) | (int.Parse(m.Groups[2].Value) << 8) | (int.Parse(m.Groups[3].Value) << 16);
        return true;
    }

    // 窓のアイコン: 左の欄の「図」と同じ、3 つの点を線でつないだ形（ファイルを持たず、起動時に描く）
    static readonly Lazy<Icon> AppIcon = new(() =>
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using var bg = new SolidBrush(Color.FromArgb(0x1b, 0x1c, 0x1f));
            g.FillEllipse(bg, 0, 0, 31, 31);
            using var pen = new Pen(Color.FromArgb(0x6e, 0xa8, 0xf0), 2.4f);
            g.DrawLine(pen, 9, 10, 23, 10);
            g.DrawLine(pen, 9, 10, 16, 23);
            g.DrawLine(pen, 23, 10, 16, 23);
            using var dot = new SolidBrush(Color.FromArgb(0xeb, 0xe9, 0xe3));
            foreach (var (x, y) in new[] { (9, 10), (23, 10), (16, 23) }) g.FillEllipse(dot, x - 4, y - 4, 8, 8);
        }
        return Icon.FromHandle(bmp.GetHicon());
    });

    static string UserDataFolder()
    {
        // 普段のブラウザとは別の、この窓だけのプロファイル
        var dir = Path.Combine(AppDataDir, "WebView2");
        Directory.CreateDirectory(dir);
        return dir;
    }

    async Task StartAsync()
    {
        try
        {
            var envOpt = new CoreWebView2EnvironmentOptions
            {
                AreBrowserExtensionsEnabled = false,
                AllowSingleSignOnUsingOSPrimaryAccount = false,
                AdditionalBrowserArguments = "--disable-background-networking --disable-sync --no-pings",
            };
            _env ??= await CoreWebView2Environment.CreateAsync(null, UserDataFolder(), envOpt);
            await _view.EnsureCoreWebView2Async(_env);
            // 覚えている倍率で開く。Ctrl + ホイールで変えたときも覚える
            Open.Add(this);
            FormClosed += (_, _) => Open.Remove(this);
            if (_opt.CheckDir == null) _view.ZoomFactor = SavedZoom();
            _view.ZoomFactorChanged += (_, _) =>
            {
                if (_opt.CheckDir == null) SetZoomAll(_view.ZoomFactor);
            };
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Fail("WebView2 の実行環境が無い。Microsoft の「WebView2 Runtime」を入れる。");
            return;
        }
        catch (Exception e)
        {
            Fail($"窓を用意できなかった: {e.Message}");
            return;
        }

        var core = _view.CoreWebView2;
        var s = core.Settings;
        s.AreDevToolsEnabled = _opt.DevTools || _opt.CheckDir != null;
        s.AreHostObjectsAllowed = false;
        // 題名の帯を画面で描くときだけ、画面から窓への知らせ（min・max・close の 3 つだけ）を受ける。
        // つかんで動かす所は画面の CSS（app-region: drag）で決める
        s.IsWebMessageEnabled = Frameless;
        s.IsNonClientRegionSupportEnabled = Frameless;
        if (Frameless)
        {
            await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__agentfindingsHost = 'window';");
            core.WebMessageReceived += (_, e) =>
            {
                // 開いた場所（同じページ・同じサーバー）からの知らせだけ
                if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var src) || _guard.Navigation(e.Source) != Guard.Nav.Allow) return;
                string? msg;
                try
                {
                    msg = e.TryGetWebMessageAsString();
                }
                catch (ArgumentException)
                {
                    return;
                }
                switch (msg)
                {
                    case "min": WindowState = FormWindowState.Minimized; break;
                    case "max": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
                    case "close": Close(); break;
                }
            };
            core.NavigationCompleted += (_, _) => OnFrameResize();
        }
        s.IsStatusBarEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        // ブラウザのキー（Ctrl+F のページ内検索、Ctrl+P の印刷、F12 の開発者ツール、F5 の再読み込み）を切り、
        // ページのキー（探す・ファイルを開く・定義へ）に渡す
        s.AreBrowserAcceleratorKeysEnabled = false;
        // SmartScreen は開いた URL を外へ問い合わせるので切る（開くのは手元のファイルとこの PC のサーバーだけ）
        s.IsReputationCheckingRequired = false;

        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) =>
        {
            if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var u)) return;
            if (u.Scheme is not ("http" or "https" or "ws" or "wss")) return;
            if (_guard.RequestAllowed(u)) return;
            lock (_guard.BlockedRequests) _guard.BlockedRequests.Add(e.Request.Uri);
            e.Response = _env!.CreateWebResourceResponse(null, 403, "Blocked by AgentFindings window", "");
        };
        core.NavigationStarting += (_, e) =>
        {
            switch (_guard.Navigation(e.Uri))
            {
                case Guard.Nav.Allow:
                    return;
                case Guard.Nav.Editor:
                    e.Cancel = true;
                    OpenEditor(e.Uri);
                    return;
                default:
                    e.Cancel = true;
                    _guard.BlockedNavigations.Add(e.Uri);
                    return;
            }
        };
        core.FrameNavigationStarting += (_, e) =>
        {
            // about:srcdoc は、画面が自分で中身を渡した枠（解説の HTML の図。sandbox で外とつながらない）。
            // 枠から外のページへ移るのは、ここで止めたまま
            if (e.Uri == "about:blank" || e.Uri == "about:srcdoc") return;
            e.Cancel = true;
            _guard.BlockedNavigations.Add(e.Uri);
        };
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true; // 外のアプリは OpenEditor からだけ開く
        core.NewWindowRequested += (_, e) =>
        {
            // 開いてよい別の窓は、画面の操作で開く「ビューだけの窓」（同じページの #pane=ビュー）だけ。
            // ビューは英小文字の名前か、固定したコード（pin-番号）
            if (_opt.CheckDir == null && e.IsUserInitiated && _guard.Navigation(e.Uri) == Guard.Nav.Allow
                && Uri.TryCreate(e.Uri, UriKind.Absolute, out var nu) && System.Text.RegularExpressions.Regex.IsMatch(nu.Fragment, @"[#&]pane=([a-z]+|pin-[0-9]{1,6})(&|$)"))
            {
                OpenPane(e);
                return;
            }
            e.Handled = true;
            _guard.BlockedNavigations.Add(e.Uri);
        };
        if (_request != null) core.WindowCloseRequested += (_, _) => BeginInvoke(Close);
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.DownloadStarting += OnDownloadStarting;
        core.DocumentTitleChanged += (_, _) => Text = string.IsNullOrWhiteSpace(core.DocumentTitle) ? _opt.Title : core.DocumentTitle;
        core.ProcessFailed += (_, e) =>
        {
            _errors.Add($"WebView2 のプロセスが落ちた: {e.ProcessFailedKind}");
            if (_opt.CheckDir == null) MessageBox.Show(this, $"画面のプロセスが止まった（{e.ProcessFailedKind}）。開き直す。", "AgentFindings");
        };

        if (_opt.CheckDir != null) await WatchErrorsAsync(core);

        core.NavigationCompleted += async (_, e) =>
        {
            if (!e.IsSuccess)
            {
                _errors.Add($"開けなかった: {e.WebErrorStatus}");
                if (_opt.CheckDir != null && !_loaded) FinishCheck(2);
                return;
            }
            // 題名の帯の色を画面に合わせる（明るい・暗いの切り替えにも追いつく）
            await SyncCaptionAsync(core);
            if (_captionTimer == null)
            {
                _captionTimer = new System.Windows.Forms.Timer { Interval = 800 };
                _captionTimer.Tick += async (_, _) => await SyncCaptionAsync(core);
                _captionTimer.Start();
                FormClosed += (_, _) => _captionTimer.Dispose();
            }
            if (_loaded) return;
            _loaded = true;
            if (_opt.CheckDir != null) await RunCheckAsync(core);
        };
        if (_request != null)
        {
            // 画面の window.open に、この窓を渡す（開いた側と postMessage でやりとりできる）
            _request.NewWindow = core;
            _request.Handled = true;
            _deferral!.Complete();
            return;
        }
        core.Navigate(_opt.Target.AbsoluteUri);
    }

    // 解説だけの窓を開く（場所の指定が無ければ、画面の右半分）
    void OpenPane(CoreWebView2NewWindowRequestedEventArgs e)
    {
        var deferral = e.GetDeferral();
        var f = new MainForm(_opt, _guard, _env, e, deferral) { StartPosition = FormStartPosition.Manual };
        var wf = e.WindowFeatures;
        var area = Screen.FromControl(this).WorkingArea;
        var w = wf.HasSize ? (int)wf.Width : area.Width / 2;
        var h = wf.HasSize ? (int)wf.Height : area.Height;
        f.ClientSize = new Size(Math.Min(w, area.Width), Math.Min(h, area.Height));
        // つまみを窓の外で離したときは、離した所に開く（画面からはみ出さないように寄せる）
        if (wf.HasPosition)
        {
            var at = Screen.FromPoint(new Point((int)wf.Left, (int)wf.Top)).WorkingArea;
            f.Location = new Point(Math.Clamp((int)wf.Left, at.Left, Math.Max(at.Left, at.Right - f.Width)), Math.Clamp((int)wf.Top, at.Top, Math.Max(at.Top, at.Bottom - f.Height)));
        }
        else f.Location = new Point(Math.Max(area.Left, area.Right - f.Width), area.Top);
        f.Show();
    }

    void OpenEditor(string uri)
    {
        try
        {
            Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"エディタを開けなかった: {ex.Message}", "AgentFindings");
        }
    }

    // 書き出しは「名前を付けて保存」で、置く場所を人が決める
    void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        if (_opt.CheckDir != null)
        {
            e.Cancel = true;
            return;
        }
        var deferral = e.GetDeferral();
        BeginInvoke(() =>
        {
            try
            {
                using var dlg = new SaveFileDialog { FileName = Path.GetFileName(e.ResultFilePath), OverwritePrompt = true };
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    e.ResultFilePath = dlg.FileName;
                    e.Handled = true;
                }
                else e.Cancel = true;
            }
            finally
            {
                deferral.Complete();
            }
        });
    }

    async Task WatchErrorsAsync(CoreWebView2 core)
    {
        await core.CallDevToolsProtocolMethodAsync("Runtime.enable", "{}");
        await core.CallDevToolsProtocolMethodAsync("Log.enable", "{}");
        core.GetDevToolsProtocolEventReceiver("Runtime.exceptionThrown").DevToolsProtocolEventReceived += (_, e) =>
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            var d = doc.RootElement.GetProperty("exceptionDetails");
            var text = d.TryGetProperty("exception", out var ex) && ex.TryGetProperty("description", out var desc) ? desc.GetString() : d.GetProperty("text").GetString();
            _errors.Add($"script: {text}");
        };
        core.GetDevToolsProtocolEventReceiver("Runtime.consoleAPICalled").DevToolsProtocolEventReceived += (_, e) =>
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            if (doc.RootElement.GetProperty("type").GetString() != "error") return;
            var parts = doc.RootElement.GetProperty("args").EnumerateArray().Select(a => a.TryGetProperty("value", out var v) ? v.ToString() : a.TryGetProperty("description", out var dd) ? dd.GetString() : "?");
            _errors.Add($"console: {string.Join(" ", parts)}");
        };
        core.GetDevToolsProtocolEventReceiver("Log.entryAdded").DevToolsProtocolEventReceived += (_, e) =>
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            var entry = doc.RootElement.GetProperty("entry");
            if (entry.GetProperty("level").GetString() != "error") return;
            _errors.Add($"log: {entry.GetProperty("text").GetString()}");
        };
    }

    async Task RunCheckAsync(CoreWebView2 core)
    {
        var dir = _opt.CheckDir!;
        Directory.CreateDirectory(dir);
        var shots = new List<string>();
        try
        {
            await Task.Delay(_opt.WaitMs);
            var tabs = await core.ExecuteScriptAsync("Array.from(document.querySelectorAll('[role=tab]')).map(t => t.textContent.trim())");
            var names = JsonSerializer.Deserialize<string[]>(tabs) ?? Array.Empty<string>();
            if (names.Length == 0) shots.Add(await ShotAsync(core, dir, "page"));
            for (var i = 0; i < names.Length; i++)
            {
                await core.ExecuteScriptAsync($"(document.querySelectorAll('[role=tab]')[{i}] || {{click(){{}}}}).click()");
                await Task.Delay(500);
                shots.Add(await ShotAsync(core, dir, $"tab{i + 1}"));
            }
        }
        catch (Exception ex)
        {
            _errors.Add($"check: {ex.Message}");
        }
        var bad = _errors.Count > 0 || _guard.BlockedRequests.Count > 0 || _guard.BlockedNavigations.Count > 0;
        var report = new
        {
            target = _opt.Target.AbsoluteUri,
            runtime = _env?.BrowserVersionString,
            errors = _errors,
            blockedRequests = _guard.BlockedRequests,
            blockedNavigations = _guard.BlockedNavigations,
            screenshots = shots,
            ok = !bad,
        };
        File.WriteAllText(Path.Combine(dir, "report.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }), new UTF8Encoding(false));
        FinishCheck(bad ? 1 : 0);
    }

    static async Task<string> ShotAsync(CoreWebView2 core, string dir, string name)
    {
        var file = Path.Combine(dir, name + ".png");
        await using var fs = File.Create(file);
        await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
        return file;
    }

    void FinishCheck(int code)
    {
        ExitCode = code;
        if (_opt.CheckDir != null && code == 2)
        {
            Directory.CreateDirectory(_opt.CheckDir);
            File.WriteAllText(Path.Combine(_opt.CheckDir, "report.json"), JsonSerializer.Serialize(new { target = _opt.Target.AbsoluteUri, errors = _errors, ok = false }), new UTF8Encoding(false));
        }
        BeginInvoke(Close);
    }

    void Fail(string msg)
    {
        _errors.Add(msg);
        if (_opt.CheckDir != null) FinishCheck(2);
        else
        {
            MessageBox.Show(this, msg, "AgentFindings");
            ExitCode = 2;
            Close();
        }
    }
}

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        Options opt;
        try
        {
            opt = Options.Parse(args);
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message + "\n\n使い方: AgentFindingsWindow <page.html | http://127.0.0.1:PORT/>", "AgentFindings");
            return 2;
        }
        ApplicationConfiguration.Initialize();
        using var form = new MainForm(opt);
        Application.Run(form);
        return form.ExitCode;
    }
}
