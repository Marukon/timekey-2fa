<?php
declare(strict_types=1);

final class Problem extends RuntimeException {
    public function __construct(string $message, public int $status = 422) { parent::__construct($message); }
}

function assertPrivateDir(string $dir,string $root): void {
    $root=realpath($root);
    if ($root===false) throw new RuntimeException('无法确定站点根目录');
    $dir=realpath($dir);
    if ($dir===false) throw new RuntimeException('无法确定数据目录');
    $dir=rtrim(str_replace('\\','/',$dir),'/').'/'; $root=rtrim(str_replace('\\','/',$root),'/').'/';
    if (PHP_OS_FAMILY==='Windows') { $root=strtolower($root); $dir=strtolower($dir); }
    if (str_starts_with($dir,$root)) throw new Problem('数据目录必须位于站点根目录之外，请检查站点运行目录和数据目录配置。',503);
}
function db(): PDO {
    static $db;
    if ($db) return $db;
    umask(0077);
    $projectRoot = dirname(__DIR__, 2);
    $dir = getenv('XUHUAUTH_DATA_DIR') ?: $projectRoot . '/private';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('无法创建数据目录');
    assertPrivateDir($dir,$projectRoot.'/public');
    if (PHP_SAPI!=='cli' && !empty($_SERVER['DOCUMENT_ROOT'])) assertPrivateDir($dir,$_SERVER['DOCUMENT_ROOT']);
    $db = new PDO('sqlite:' . $dir . '/vault.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $db->exec("PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS vault (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, box TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS setup (id INTEGER PRIMARY KEY CHECK(id=1), verifier TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS auth_budget (id INTEGER PRIMARY KEY CHECK(id=1), since INTEGER NOT NULL, n INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (ip TEXT PRIMARY KEY, since INTEGER NOT NULL, n INTEGER NOT NULL)");
    return $db;
}

function txn(callable $work): mixed {
    $db = db();
    $db->exec('BEGIN IMMEDIATE');
    try { $result = $work($db); $db->exec('COMMIT'); return $result; }
    catch (Throwable $e) { $db->exec('ROLLBACK'); throw $e; }
}

function vaultRow(): array|false { return db()->query('SELECT salt,box FROM vault WHERE id=1')->fetch(PDO::FETCH_ASSOC); }
function vaultReady(): bool { return (bool)db()->query('SELECT 1 FROM vault WHERE id=1')->fetchColumn(); }

function derive(string $password, string $salt): string {
    return sodium_crypto_pwhash(32, $password, $salt, 3, 67108864, SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
}
function sealVault(array $vault, string $key): string {
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return base64_encode($nonce . sodium_crypto_secretbox(json_encode($vault, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), $nonce, $key));
}
function openVault(string $box, string $key): array|false {
    $bytes = base64_decode($box, true);
    if ($bytes === false || strlen($bytes) < 40) throw new RuntimeException('存储格式错误');
    $plain = sodium_crypto_secretbox_open(substr($bytes, 24), substr($bytes, 0, 24), $key);
    return $plain === false ? false : json_decode($plain, true, 16, JSON_THROW_ON_ERROR);
}
function vaultData(string $key): array {
    $row = vaultRow();
    if (!$row || ($data = openVault($row['box'], $key)) === false) throw new Problem('请重新解锁。', 401);
    return $data;
}
function mutate(string $key, callable $change): mixed {
    return txn(function ($db) use ($key, $change) {
        $vault = vaultData($key);
        $result = $change($vault);
        $db->prepare('UPDATE vault SET box=? WHERE id=1')->execute([sealVault($vault, $key)]);
        return $result;
    });
}
function ownerName(): string { return (string)db()->query('SELECT username FROM owner WHERE id=1')->fetchColumn(); }
function validUsername(mixed $name): string {
    if (!is_string($name) || !preg_match('/^[^\p{C}\s][^\p{C}]{0,63}$/uD', trim($name))) throw new Problem('用户名须为 1–64 个字符。');
    return trim($name);
}
function createVault(string $token, string $password, ?string $username=null): string {
    if (strlen($password) > 512 || preg_match_all('/./us',$password) < 12) throw new Problem('主密码须至少 12 个字符，且不超过 512 字节。');
    return txn(function ($db) use ($token, $password, $username) {
        if (vaultReady()) throw new Problem('保险库已经启用，请刷新后解锁。', 409);
        $verifier = $db->query('SELECT verifier FROM setup WHERE id=1')->fetchColumn();
        if (!$verifier || !hash_equals($verifier, hash('sha256', $token))) throw new Problem('初始化码无效，请在服务器运行 php app/bin/setup.php 获取。', 403);
        $salt = random_bytes(16); $key = derive($password, $salt);
        $db->prepare('INSERT INTO vault VALUES(1,?,?)')->execute([base64_encode($salt), sealVault(['groups'=>[], 'accounts'=>[]], $key)]);
        $db->exec('DELETE FROM setup');
        if ($username!==null) $db->prepare('INSERT INTO owner VALUES(1,?)')->execute([validUsername($username)]);
        return $key;
    });
}
function unlockVault(string $password, string $ip, string $username=''): string {
    if (strlen($password) > 512 || $password === '') throw new Problem('请输入有效的主密码。');
    txn(function ($db) use ($ip) {
        // One private vault: cap expensive password checks across sources as well as per address.
        $budget=$db->query('SELECT since,n FROM auth_budget WHERE id=1')->fetch(PDO::FETCH_ASSOC);
        $now=time();
        $db->prepare('DELETE FROM attempts WHERE since <= ?')->execute([time() - 300]);
        $s = $db->prepare('SELECT n FROM attempts WHERE ip=?'); $s->execute([$ip]);
        if ((int)$s->fetchColumn() >= 8) throw new Problem('尝试次数过多，请在 5 分钟后重试。', 429);
        if ($budget && $now-(int)$budget['since']<60 && (int)$budget['n']>=32) throw new Problem('保险库验证请求过多，请稍后重试。',429);
        if (!$budget || $now-(int)$budget['since']>=60) $db->prepare('INSERT OR REPLACE INTO auth_budget VALUES(1,?,1)')->execute([$now]);
        else $db->exec('UPDATE auth_budget SET n=n+1 WHERE id=1');
        $db->prepare('INSERT INTO attempts VALUES(?,?,1) ON CONFLICT(ip) DO UPDATE SET n=n+1')->execute([$ip,time()]);
    });
    $row = vaultRow();
    if (!$row) throw new Problem('请先初始化保险库。', 409);
    $key = derive($password, base64_decode($row['salt']));
    $name=ownerName();
    if (openVault($row['box'], $key) === false || ($name!=='' && !hash_equals($name,trim($username)))) throw new Problem('用户名或主密码不正确。', 403);
    db()->prepare('DELETE FROM attempts WHERE ip=?')->execute([$ip]);
    return $key;
}
