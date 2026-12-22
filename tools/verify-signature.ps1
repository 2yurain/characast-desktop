param([Parameter(Mandatory)][string]$FilePath, [Parameter(Mandatory)][string]$Publisher)
$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $FilePath
if ($signature.Status -ne 'Valid') { throw "Invalid Authenticode signature ($($signature.Status))" }
if (-not $signature.TimeStamperCertificate) { throw 'Missing timestamp' }
$cert = $signature.SignerCertificate
if ($cert.Subject -eq $cert.Issuer -or $cert.GetNameInfo('SimpleName', $false) -cne $Publisher) {
  throw 'Windows publisher mismatch'
}
