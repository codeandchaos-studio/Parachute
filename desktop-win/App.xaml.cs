using System.IO;
using System.IO.Pipes;
using System.Windows;

namespace Parachute.Win;

public partial class App : System.Windows.Application
{
    private const string PipeName = "CODE_AND_CHAOS_PARACHUTE_IPC";
    private static Mutex? _singleInstance;
    private MainWindow? _mainWindow;
    private CancellationTokenSource? _pipeCts;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        var startBackground = e.Args.Any(a => string.Equals(a, "--background", StringComparison.OrdinalIgnoreCase));
        var sendPaths = ExtractSendArgs(e.Args);
        _singleInstance = new Mutex(true, "Local\\CODE_AND_CHAOS_PARACHUTE_APP", out var isFirst);
        if (!isFirst)
        {
            if (sendPaths.Count > 0) SendArgsToExistingInstance(sendPaths);
            else if (!startBackground) SendArgsToExistingInstance(["__OPEN__"]);
            Shutdown();
            return;
        }

        _mainWindow = new MainWindow(sendPaths, startBackground);
        MainWindow = _mainWindow;
        if (!startBackground) _mainWindow.Show();

        _pipeCts = new CancellationTokenSource();
        StartIpcServer(_pipeCts.Token);
    }

    private void StartIpcServer(CancellationToken ct)
    {
        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    await using var server = new NamedPipeServerStream(PipeName, PipeDirection.In, 1, PipeTransmissionMode.Message, PipeOptions.Asynchronous);
                    await server.WaitForConnectionAsync(ct);
                    using var reader = new StreamReader(server);
                    var lines = new List<string>();
                    string? line;
                    while ((line = await reader.ReadLineAsync(ct)) != null)
                    {
                        if (!string.IsNullOrWhiteSpace(line)) lines.Add(line);
                    }
                    if (lines.Count > 0 && _mainWindow != null)
                    {
                        _ = Dispatcher.BeginInvoke(() => _mainWindow.HandleExternalArgs(lines));
                    }
                }
                catch (OperationCanceledException) { break; }
                catch { }
            }
        }, ct);
    }

    private static List<string> ExtractSendArgs(string[] args)
    {
        var list = new List<string>();
        for (int i = 0; i < args.Length; i++)
        {
            if (string.Equals(args[i], "--send", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                list.Add(args[++i]);
            else if (File.Exists(args[i]) || Directory.Exists(args[i]))
                list.Add(args[i]);
        }
        return list;
    }

    private static void SendArgsToExistingInstance(List<string> lines)
    {
        try
        {
            using var client = new NamedPipeClientStream(".", PipeName, PipeDirection.Out);
            client.Connect(1500);
            using var writer = new StreamWriter(client) { AutoFlush = true };
            foreach (var l in lines) writer.WriteLine(l);
        }
        catch { }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _pipeCts?.Cancel();
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
