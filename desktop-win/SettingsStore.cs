using System.IO;
using System.Text.Json;
using Microsoft.Win32;

namespace Parachute.Win;

public sealed class SettingsStore
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    public bool PortableMode { get; }
    public string DataDirectory { get; }

    private string SettingsPath => Path.Combine(DataDirectory, "settings.json");
    private string FavoritesPath => Path.Combine(DataDirectory, "favorites.json");
    private string HistoryPath => Path.Combine(DataDirectory, "history.json");

    public AppSettings Settings { get; private set; }
    public List<FavoriteDevice> Favorites { get; private set; }
    public List<HistoryEntry> History { get; private set; }

    public SettingsStore()
    {
        var exeDir = AppContext.BaseDirectory;
        var installRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs",
            "Parachute");

        var isInstalled = exeDir.TrimEnd(Path.DirectorySeparatorChar)
            .StartsWith(installRoot.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase);

        if (!isInstalled && CanWriteDirectory(exeDir))
        {
            PortableMode = true;
            DataDirectory = Path.Combine(exeDir, "Parachute-Data");
        }
        else
        {
            PortableMode = false;
            DataDirectory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Parachute");
        }

        Directory.CreateDirectory(DataDirectory);
        Settings = Load<AppSettings>(SettingsPath) ?? new AppSettings();
        Directory.CreateDirectory(EnsureDownloadFolder(Settings.DownloadFolder));
        Favorites = Load<List<FavoriteDevice>>(FavoritesPath) ?? new List<FavoriteDevice>();
        History = Load<List<HistoryEntry>>(HistoryPath) ?? new List<HistoryEntry>();
        ApplyContextMenu(Settings.ContextMenuEnabled);
        // Only overwrite boot auto-start when an existing settings file is present (respects Setup wizard choice on first run)
        if (File.Exists(SettingsPath))
        {
            ApplyAutoStart(Settings.AutoStart);
        }
    }

    public void SaveSettings()
    {
        Save(SettingsPath, Settings);
        ApplyContextMenu(Settings.ContextMenuEnabled);
        ApplyAutoStart(Settings.AutoStart);
    }

    public void SaveFavorites() => Save(FavoritesPath, Favorites);

    public void SaveHistory()
    {
        if (History.Count > 200) History = History.Take(200).ToList();
        Save(HistoryPath, History);
    }

    public void AddHistory(HistoryEntry entry)
    {
        History.Insert(0, entry);
        SaveHistory();
    }

    public string ResolveSortCategory(string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        return ext switch
        {
            ".exe" or ".msi" or ".msix" or ".apk" or ".apks" or ".xapk" or ".ipa" or ".dmg" or ".pkg" or ".deb" => "Programs",
            ".zip" or ".rar" or ".7z" or ".tar" or ".gz" or ".bz2" or ".xz" or ".tgz" or ".iso" => "Compressed",
            ".pdf" or ".doc" or ".docx" or ".xls" or ".xlsx" or ".ppt" or ".pptx" or ".txt" or ".md" or ".rtf" or ".csv" or ".tsv" or ".epub" or ".url" or ".webloc" or ".html" or ".htm" => "Documents",
            ".mp3" or ".flac" or ".wav" or ".aac" or ".m4a" or ".opus" or ".wma" or ".ogg" or ".amr" => "Music",
            ".mp4" or ".mov" or ".mkv" or ".avi" or ".webm" or ".m4v" or ".flv" or ".wmv" or ".3gp" => "Video",
            ".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".bmp" or ".heic" or ".heif" or ".avif" or ".tiff" or ".tif" or ".svg" or ".dng" => "Pictures",
            _ => "Others",
        };
    }

    public string ResolveReceiveFolder(string fileName)
    {
        if (!Settings.SmartAutoSort)
        {
            Directory.CreateDirectory(Settings.DownloadFolder);
            return Settings.DownloadFolder;
        }

        var category = ResolveSortCategory(fileName);
        string target = category switch
        {
            "Pictures" => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "Parachute"),
            "Video" => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyVideos), "Parachute"),
            "Music" => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyMusic), "Parachute"),
            "Documents" => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Parachute"),
            "Programs" => Path.Combine(Settings.DownloadFolder, "Programs"),
            "Compressed" => Path.Combine(Settings.DownloadFolder, "Compressed"),
            _ => Settings.DownloadFolder,
        };
        try
        {
            Directory.CreateDirectory(target);
            return target;
        }
        catch
        {
            Directory.CreateDirectory(Settings.DownloadFolder);
            return Settings.DownloadFolder;
        }
    }

    public static void ApplyContextMenu(bool enabled)
    {
        try
        {
            string[] roots =
            [
                @"Software\Classes\*\shell\Parachute",
                @"Software\Classes\Directory\shell\Parachute",
            ];
            var exe = Environment.ProcessPath;
            if (string.IsNullOrEmpty(exe)) return;

            foreach (var root in roots)
            {
                if (!enabled)
                {
                    Registry.CurrentUser.DeleteSubKeyTree(root, false);
                    continue;
                }
                using var key = Registry.CurrentUser.CreateSubKey(root);
                key.SetValue("", "Send with Parachute");
                key.SetValue("Icon", $"\"{exe}\",0");
                using var cmd = key.CreateSubKey("command");
                cmd.SetValue("", $"\"{exe}\" --send \"%1\"");
            }
        }
        catch { }
    }

    public static void ApplyAutoStart(bool enabled)
    {
        try
        {
            const string runKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
            using var key = Registry.CurrentUser.OpenSubKey(runKeyPath, writable: true)
                ?? Registry.CurrentUser.CreateSubKey(runKeyPath);
            if (!enabled)
            {
                key.DeleteValue("Parachute", throwOnMissingValue: false);
                return;
            }
            var exe = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exe))
            {
                key.SetValue("Parachute", $"\"{exe}\" --background");
            }
        }
        catch { }
    }

    public static string DefaultDownloadsFolder()
    {
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.Combine(profile, "Downloads", "Parachute");
    }

    private static string EnsureDownloadFolder(string path)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(path)) return DefaultDownloadsFolder();
            Directory.CreateDirectory(path);
            return path;
        }
        catch
        {
            var fallback = DefaultDownloadsFolder();
            Directory.CreateDirectory(fallback);
            return fallback;
        }
    }

    private static bool CanWriteDirectory(string dir)
    {
        try
        {
            var probe = Path.Combine(dir, $".parachute-write-{Guid.NewGuid():N}.tmp");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch { return false; }
    }

    private static T? Load<T>(string path) where T : class
    {
        try
        {
            if (!File.Exists(path)) return null;
            return JsonSerializer.Deserialize<T>(File.ReadAllText(path), JsonOpts);
        }
        catch { return null; }
    }

    private static void Save<T>(string path, T value)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(value, JsonOpts));
        }
        catch { }
    }

    public static string GenerateAlias()
    {
        string[] adj = ["Velvet", "Quiet", "Swift", "Bright", "Amber", "Clear", "Silver", "Calm", "Crisp", "Royal"];
        string[] noun = ["Violet", "Orchid", "Canopy", "Harbor", "Signal", "Beacon", "Breeze", "Lantern", "Glider", "Comet"];
        var rng = Random.Shared;
        return $"{adj[rng.Next(adj.Length)]} {noun[rng.Next(noun.Length)]}";
    }
}
