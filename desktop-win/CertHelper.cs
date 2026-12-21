using System.IO;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Parachute.Win;

public static class CertHelper
{
    public static (X509Certificate2 Cert, string Fingerprint) LoadOrCreateCertificate(string dataDirectory)
    {
        var pfxPath = Path.Combine(dataDirectory, "device-cert.pfx");
        try
        {
            if (File.Exists(pfxPath))
            {
                var loaded = X509CertificateLoader.LoadPkcs12FromFile(pfxPath, "parachute-local", X509KeyStorageFlags.Exportable);
                if (loaded.NotAfter > DateTime.UtcNow.AddDays(7))
                {
                    return (loaded, ComputeFingerprint(loaded));
                }
                loaded.Dispose();
            }
        }
        catch
        {
            // regenerate invalid certificate
        }

        using var rsa = RSA.Create(2048);
        var req = new CertificateRequest(
            "CN=Parachute Local Device, O=CODE & CHAOS",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);

        req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, false));
        req.CertificateExtensions.Add(new X509KeyUsageExtension(
            X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, false));

        var cert = req.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(10));
        var pfxBytes = cert.Export(X509ContentType.Pfx, "parachute-local");
        Directory.CreateDirectory(dataDirectory);
        File.WriteAllBytes(pfxPath, pfxBytes);

        // Reload so Windows SChannel can reliably read the private key
        var usable = X509CertificateLoader.LoadPkcs12(pfxBytes, "parachute-local", X509KeyStorageFlags.Exportable);
        cert.Dispose();
        return (usable, ComputeFingerprint(usable));
    }

    public static string ComputeFingerprint(X509Certificate2 cert)
    {
        var hash = SHA256.HashData(cert.RawData);
        return Convert.ToHexString(hash).ToUpperInvariant();
    }
}
