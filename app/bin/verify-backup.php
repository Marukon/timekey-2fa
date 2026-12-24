<?php
declare(strict_types=1);
// Usage: php app/bin/verify-backup.php /absolute/path/file.tkbackup
// Passphrase is read from stdin, not command-line arguments.
if (PHP_SAPI!=='cli') { http_response_code(404); exit; }
function bad(string $message): never { fwrite(STDERR,$message."\n");exit(1); }
if ($argc!==2 || !str_starts_with($argv[1],'/')) bad('Usage: php app/bin/verify-backup.php /absolute/path/file.tkbackup');
if (PHP_INT_SIZE<8 || !extension_loaded('sodium') || !in_array('sqlite',PDO::getAvailableDrivers(),true)) bad('Requires 64-bit PHP, sodium, pdo_sqlite.');
$path=$argv[1];
if (!is_file($path) || is_link($path) || filesize($path)>128*1024*1024) bad('Backup missing, symlinked or too large.');
$raw=file_get_contents($path);
if ($raw===false || strlen($raw)<64 || substr($raw,0,8)!=='TK2FABK1') bad('Invalid backup format.');
fwrite(STDERR,'Backup passphrase: ');
$line=fgets(STDIN);
if ($line===false) bad('Missing passphrase.');
$password=rtrim($line,"\r\n");
if (strlen($password)<12 || strlen($password)>512) bad('Invalid passphrase length.');
try {
    $key=sodium_crypto_pwhash(32,$password,substr($raw,8,16),3,67108864,SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
    $plain=sodium_crypto_secretbox_open(substr($raw,48),substr($raw,24,24),$key);
    sodium_memzero($key);
    if ($plain===false) bad('Authentication failed: incorrect passphrase or corrupted backup.');
    if (substr($plain,0,16)!=="SQLite format 3\0") bad('Decrypted data is not SQLite.');
    $tmp=tempnam(sys_get_temp_dir(),'tk-verify-');
    if ($tmp===false) bad('Cannot create verification file.');
    chmod($tmp,0600);
    try {
        if (file_put_contents($tmp,$plain)!==strlen($plain)) bad('Temporary write failed.');
        $db=new PDO('sqlite:'.$tmp,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        if ($db->query('PRAGMA integrity_check')->fetchColumn()!=='ok') bad('SQLite integrity check failed.');
        if (!$db->query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='vault'")->fetchColumn()) bad('Missing vault table.');
        if (!$db->query('SELECT 1 FROM vault WHERE id=1')->fetchColumn()) bad('Vault not initialized.');
        $db=null;
    } finally { @unlink($tmp); }
    echo "Backup authenticated; SQLite integrity verified. No vault was modified.\n";
} catch (Throwable $e) { bad('Verification failed: '.$e->getMessage()); }
