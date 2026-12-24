<?php
declare(strict_types=1);
// CLI only. Backup a consistent SQLite snapshot, encrypt it with an independent passphrase.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (PHP_INT_SIZE < 8 || !extension_loaded('sodium') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) {
    fwrite(STDERR, "Requires 64-bit PHP, sodium and pdo_sqlite.\n"); exit(1);
}
function failBackup(string $message): never { fwrite(STDERR, $message."\n"); exit(1); }
function backupPassword(): string {
    fwrite(STDERR, "Backup passphrase (min 12 characters; supplied via stdin, not CLI arguments): ");
    $line=fgets(STDIN);
    if ($line===false) failBackup('Missing passphrase.');
    $password=rtrim($line,"\r\n");
    if (strlen($password)<12 || strlen($password)>512) failBackup('Passphrase must be 12-512 bytes.');
    return $password;
}
function dataDir(): string {
    $project=dirname(__DIR__,2);
    $dir=getenv('XUHUAUTH_DATA_DIR') ?: $project.'/private';
    $real=realpath($dir);
    if (!$real || !is_dir($real) || is_link($dir)) failBackup('Data directory not found or is a symlink.');
    $public=realpath($project.'/public');
    if ($public && str_starts_with($real.'/',rtrim($public,'/').'/')) failBackup('Data directory is publicly accessible.');
    return $real;
}
function snapshot(string $database): string {
    $tmp=tempnam(sys_get_temp_dir(),'tk2fa-');
    if ($tmp===false) failBackup('Cannot create temporary snapshot.');
    chmod($tmp,0600);
    try {
        $db=new PDO('sqlite:'.$database,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        $db->exec('PRAGMA busy_timeout=5000');
        $db->exec('VACUUM INTO '.$db->quote($tmp.'.sqlite'));
        $bytes=file_get_contents($tmp.'.sqlite');
        if ($bytes===false) failBackup('Snapshot read failed.');
        return $bytes;
    } finally { @unlink($tmp); @unlink($tmp.'.sqlite'); }
}
function encryptBackup(string $bytes,string $password): string {
    $salt=random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES);
    $key=sodium_crypto_pwhash(SODIUM_CRYPTO_SECRETBOX_KEYBYTES,$password,$salt,3,67108864,SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
    $nonce=random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    $cipher=sodium_crypto_secretbox($bytes,$nonce,$key);
    sodium_memzero($key);
    return 'TK2FABK1'.$salt.$nonce.$cipher;
}
function decryptBackup(string $bytes,string $password): string {
    if (strlen($bytes)<8+16+24+16 || substr($bytes,0,8)!=='TK2FABK1') failBackup('Invalid backup format.');
    $salt=substr($bytes,8,16); $nonce=substr($bytes,24,24);
    $key=sodium_crypto_pwhash(SODIUM_CRYPTO_SECRETBOX_KEYBYTES,$password,$salt,3,67108864,SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
    $plain=sodium_crypto_secretbox_open(substr($bytes,48),$nonce,$key);
    sodium_memzero($key);
    if ($plain===false) failBackup('Incorrect passphrase or damaged backup.');
    return $plain;
}
function atomicWrite(string $path,string $bytes): void {
    if (file_exists($path) || is_link($path)) failBackup('Destination already exists; refusing to overwrite.');
    $tmp=tempnam(dirname($path),'.timekey-');
    if ($tmp===false) failBackup('Cannot create output file.');
    chmod($tmp,0600);
    try {
        if (file_put_contents($tmp,$bytes)!==strlen($bytes)) failBackup('Failed to write output.');
        if (file_exists($path) || is_link($path) || !rename($tmp,$path)) failBackup('Cannot safely finalize output.');
    } finally { @unlink($tmp); }
}
if ($argc!==3 || !in_array($argv[1],['create','restore'],true)) failBackup('Usage: php app/bin/backup.php create|restore /absolute/path/file.tkbackup');
$action=$argv[1]; $path=$argv[2];
if (!str_starts_with($path,'/') || !is_dir(dirname($path))) failBackup('Use an absolute path in an existing directory.');
$dir=dataDir(); $database=$dir.'/vault.sqlite';
$password=backupPassword();
if ($action==='create') {
    if (!is_file($database) || is_link($database)) failBackup('Vault database not found.');
    atomicWrite($path,encryptBackup(snapshot($database),$password));
    echo "Encrypted backup created. Store the passphrase separately.\n";
} else {
    if (!is_file($path) || is_link($path)) failBackup('Backup file not found.');
    if (file_exists($database) || is_link($database)) failBackup('Restore requires an empty data directory. Never overwrite a live vault.');
    $bytes=file_get_contents($path);
    if ($bytes===false || strlen($bytes)>128*1024*1024) failBackup('Backup unreadable or too large.');
    $plain=decryptBackup($bytes,$password);
    if (substr($plain,0,16)!=="SQLite format 3\0") failBackup('Decrypted backup is not SQLite.');
    $check=tempnam($dir,'.timekey-check-');
    if ($check===false) failBackup('Cannot validate backup.');
    chmod($check,0600);
    try {
        file_put_contents($check,$plain);
        $db=new PDO('sqlite:'.$check,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
        if ($db->query('PRAGMA integrity_check')->fetchColumn()!=='ok') failBackup('SQLite integrity check failed.');
        $tables=$db->query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('vault','owner','setup')")->fetchAll(PDO::FETCH_COLUMN);
        if (!in_array('vault',$tables,true) || !$db->query('SELECT 1 FROM vault WHERE id=1')->fetchColumn()) failBackup('Not a initialized TimeKey vault.');
        $db=null;
    } finally { @unlink($check); }
    atomicWrite($database,$plain);
    echo "Vault restored. Verify HOTP counters before use.\n";
}
