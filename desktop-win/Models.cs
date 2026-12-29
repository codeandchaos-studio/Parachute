using System.Text.Json.Serialization;

namespace Parachute.Win;

public sealed class AppSettings
{
    [JsonPropertyName("alias")] public string Alias { get; set; } = SettingsStore.GenerateAlias();
    [JsonPropertyName("avatar")] public string Avatar { get; set; } = "boy_01.png";
    [JsonPropertyName("deviceModel")] public string DeviceModel { get; set; } = "Windows PC";
    [JsonPropertyName("deviceType")] public string DeviceType { get; set; } = "desktop";
    [JsonPropertyName("port")] public int Port { get; set; } = 53317;
    [JsonPropertyName("multicastAddress")] public string MulticastAddress { get; set; } = "224.0.0.167";
    [JsonPropertyName("protocol")] public string Protocol { get; set; } = "https";
    [JsonPropertyName("downloadFolder")] public string DownloadFolder { get; set; } = SettingsStore.DefaultDownloadsFolder();
    [JsonPropertyName("quickSave")] public string QuickSave { get; set; } = "off";
    [JsonPropertyName("smartAutoSort")] public bool SmartAutoSort { get; set; } = true;
    [JsonPropertyName("requirePin")] public bool RequirePin { get; set; }
    [JsonPropertyName("pinCode")] public string PinCode { get; set; } = "";
    [JsonPropertyName("minimizeToTray")] public bool MinimizeToTray { get; set; } = true;
    [JsonPropertyName("autoStart")] public bool AutoStart { get; set; }
    [JsonPropertyName("contextMenuEnabled")] public bool ContextMenuEnabled { get; set; } = true;
    [JsonPropertyName("clipboardAutoSync")] public bool ClipboardAutoSync { get; set; }
    [JsonPropertyName("autoCheckUpdates")] public bool AutoCheckUpdates { get; set; } = true;
    [JsonPropertyName("webShareEnabled")] public bool WebShareEnabled { get; set; } = true;
    [JsonPropertyName("saveTextToHistory")] public bool SaveTextToHistory { get; set; } = true;
    [JsonPropertyName("hasSeenWelcome")] public bool HasSeenWelcome { get; set; } = false;
}

public sealed class UpdateStateDto
{
    [JsonPropertyName("checking")] public bool Checking { get; set; }
    [JsonPropertyName("downloading")] public bool Downloading { get; set; }
    [JsonPropertyName("progress")] public int Progress { get; set; }
    [JsonPropertyName("available")] public bool Available { get; set; }
    [JsonPropertyName("showPopup")] public bool ShowPopup { get; set; }
    [JsonPropertyName("latestVersion")] public string LatestVersion { get; set; } = "";
    [JsonPropertyName("releaseNotes")] public string ReleaseNotes { get; set; } = "";
    [JsonPropertyName("downloadSizeBytes")] public long DownloadSizeBytes { get; set; }
    [JsonPropertyName("lastCheckedAt")] public long LastCheckedAt { get; set; }
    [JsonPropertyName("statusMessage")] public string StatusMessage { get; set; } = "Ready to check for updates";
    [JsonPropertyName("error")] public string? Error { get; set; }
}

public sealed class PeerDevice
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("alias")] public string Alias { get; set; } = "";
    [JsonPropertyName("avatar")] public string Avatar { get; set; } = "boy_01.png";
    [JsonPropertyName("version")] public string Version { get; set; } = "2.0";
    [JsonPropertyName("deviceModel")] public string DeviceModel { get; set; } = "";
    [JsonPropertyName("deviceType")] public string DeviceType { get; set; } = "desktop";
    [JsonPropertyName("fingerprint")] public string Fingerprint { get; set; } = "";
    [JsonPropertyName("ip")] public string Ip { get; set; } = "";
    [JsonPropertyName("port")] public int Port { get; set; } = 53317;
    [JsonPropertyName("protocol")] public string Protocol { get; set; } = "https";
    [JsonPropertyName("download")] public bool Download { get; set; }
    [JsonPropertyName("lastSeen")] public long LastSeen { get; set; }
    [JsonPropertyName("favorite")] public bool Favorite { get; set; }
    [JsonPropertyName("verified")] public bool Verified { get; set; }
    [JsonPropertyName("directHotspot")] public bool DirectHotspot { get; set; }
}

public sealed class StagedItem
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("fileName")] public string FileName { get; set; } = "";
    [JsonPropertyName("size")] public long Size { get; set; }
    [JsonPropertyName("fileType")] public string FileType { get; set; } = "application/octet-stream";
    [JsonPropertyName("isText")] public bool IsText { get; set; }
    [JsonPropertyName("preview")] public string? Preview { get; set; }
    [JsonPropertyName("thumbDataUrl")] public string? ThumbDataUrl { get; set; }
    [JsonPropertyName("pageCount")] public int? PageCount { get; set; }
    [JsonPropertyName("lastModifiedMs")] public long? LastModifiedMs { get; set; }
    [JsonPropertyName("localPath")] public string? LocalPath { get; set; }
}

public sealed class FavoriteDevice
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("alias")] public string Alias { get; set; } = "";
    [JsonPropertyName("avatar")] public string Avatar { get; set; } = "boy_01.png";
    [JsonPropertyName("ip")] public string Ip { get; set; } = "";
    [JsonPropertyName("port")] public int Port { get; set; } = 53317;
    [JsonPropertyName("protocol")] public string Protocol { get; set; } = "https";
    [JsonPropertyName("deviceType")] public string DeviceType { get; set; } = "desktop";
    [JsonPropertyName("deviceModel")] public string DeviceModel { get; set; } = "";
    [JsonPropertyName("fingerprint")] public string Fingerprint { get; set; } = "";
    [JsonPropertyName("verified")] public bool Verified { get; set; }
}

public sealed class HistoryEntry
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("direction")] public string Direction { get; set; } = "receive";
    [JsonPropertyName("peerAlias")] public string PeerAlias { get; set; } = "";
    [JsonPropertyName("peerAvatar")] public string PeerAvatar { get; set; } = "boy_01.png";
    [JsonPropertyName("peerIp")] public string PeerIp { get; set; } = "";
    [JsonPropertyName("fileNames")] public List<string> FileNames { get; set; } = new();
    [JsonPropertyName("totalBytes")] public long TotalBytes { get; set; }
    [JsonPropertyName("status")] public string Status { get; set; } = "done";
    [JsonPropertyName("timestamp")] public long Timestamp { get; set; }
    [JsonPropertyName("savedPath")] public string? SavedPath { get; set; }
    [JsonPropertyName("savedFolder")] public string? SavedFolder { get; set; }
    [JsonPropertyName("savedUri")] public string? SavedUri { get; set; }
    [JsonPropertyName("category")] public string? Category { get; set; }
    [JsonPropertyName("fileType")] public string? FileType { get; set; }
    [JsonPropertyName("batchLabel")] public string? BatchLabel { get; set; }
    [JsonPropertyName("textPreview")] public string? TextPreview { get; set; }
}

public sealed class IncomingRequestDto
{
    [JsonPropertyName("sessionId")] public string SessionId { get; set; } = "";
    [JsonPropertyName("peer")] public PeerDevice Peer { get; set; } = new();
    [JsonPropertyName("files")] public List<StagedItem> Files { get; set; } = new();
    [JsonPropertyName("totalSize")] public long TotalSize { get; set; }
    [JsonPropertyName("requiresPin")] public bool RequiresPin { get; set; }
    [JsonPropertyName("receivedAt")] public long ReceivedAt { get; set; }
}

public sealed class TransferFileProgressDto
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("fileName")] public string FileName { get; set; } = "";
    [JsonPropertyName("size")] public long Size { get; set; }
    [JsonPropertyName("transferred")] public long Transferred { get; set; }
    [JsonPropertyName("status")] public string Status { get; set; } = "pending";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("verifiedChunks")] public int VerifiedChunks { get; set; }
    [JsonPropertyName("totalChunks")] public int TotalChunks { get; set; }
}

public sealed class ActiveTransferDto
{
    [JsonPropertyName("sessionId")] public string SessionId { get; set; } = "";
    [JsonPropertyName("direction")] public string Direction { get; set; } = "send";
    [JsonPropertyName("peerAlias")] public string PeerAlias { get; set; } = "";
    [JsonPropertyName("peerAvatar")] public string PeerAvatar { get; set; } = "boy_01.png";
    [JsonPropertyName("peerIp")] public string PeerIp { get; set; } = "";
    [JsonPropertyName("status")] public string Status { get; set; } = "waiting";
    [JsonPropertyName("totalBytes")] public long TotalBytes { get; set; }
    [JsonPropertyName("transferredBytes")] public long TransferredBytes { get; set; }
    [JsonPropertyName("speedBytesPerSec")] public double SpeedBytesPerSec { get; set; }
    [JsonPropertyName("resumable")] public bool Resumable { get; set; } = true;
    [JsonPropertyName("files")] public List<TransferFileProgressDto> Files { get; set; } = new();
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("savedFolder")] public string? SavedFolder { get; set; }
}

public sealed class QrShareDto
{
    [JsonPropertyName("enabled")] public bool Enabled { get; set; }
    [JsonPropertyName("token")] public string Token { get; set; } = "";
    [JsonPropertyName("url")] public string Url { get; set; } = "";
    [JsonPropertyName("expiresAt")] public long ExpiresAt { get; set; }
    [JsonPropertyName("secondsLeft")] public int SecondsLeft { get; set; }
    [JsonPropertyName("pinRequired")] public bool PinRequired { get; set; }
    [JsonPropertyName("fileCount")] public int FileCount { get; set; }
}

public sealed class DirectLinkDto
{
    [JsonPropertyName("hotspotDetected")] public bool HotspotDetected { get; set; }
    [JsonPropertyName("modeLabel")] public string ModeLabel { get; set; } = "Local Wi-Fi";
    [JsonPropertyName("localIp")] public string LocalIp { get; set; } = "127.0.0.1";
    [JsonPropertyName("hint")] public string Hint { get; set; } = "";
}

public sealed class AppSnapshot
{
    [JsonPropertyName("version")] public string Version { get; set; } = "1.0.0";
    [JsonPropertyName("platform")] public string Platform { get; set; } = "windows";
    [JsonPropertyName("portableMode")] public bool PortableMode { get; set; }
    [JsonPropertyName("localIp")] public string LocalIp { get; set; } = "127.0.0.1";
    [JsonPropertyName("allIps")] public List<string> AllIps { get; set; } = new();
    [JsonPropertyName("fingerprint")] public string Fingerprint { get; set; } = "";
    [JsonPropertyName("serverRunning")] public bool ServerRunning { get; set; }
    [JsonPropertyName("serverError")] public string? ServerError { get; set; }
    [JsonPropertyName("scanning")] public bool Scanning { get; set; }
    [JsonPropertyName("settings")] public AppSettings Settings { get; set; } = new();
    [JsonPropertyName("peers")] public List<PeerDevice> Peers { get; set; } = new();
    [JsonPropertyName("favorites")] public List<FavoriteDevice> Favorites { get; set; } = new();
    [JsonPropertyName("staged")] public List<StagedItem> Staged { get; set; } = new();
    [JsonPropertyName("history")] public List<HistoryEntry> History { get; set; } = new();
    [JsonPropertyName("incoming")] public IncomingRequestDto? Incoming { get; set; }
    [JsonPropertyName("activeTransfer")] public ActiveTransferDto? ActiveTransfer { get; set; }
    [JsonPropertyName("qrShare")] public QrShareDto QrShare { get; set; } = new();
    [JsonPropertyName("directLink")] public DirectLinkDto DirectLink { get; set; } = new();
    [JsonPropertyName("updateState")] public UpdateStateDto UpdateState { get; set; } = new();
}
