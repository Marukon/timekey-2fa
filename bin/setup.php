<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/lib/vault.php';
if (!extension_loaded('sodium') || !in_array('sqlite',PDO::getAvailableDrivers(),true) || PHP_INT_SIZE < 8) { fwrite(STDERR,"需要 64 位 PHP 8.1+、sodium 和 pdo_sqlite。\n"); exit(1); }
$token = bin2hex(random_bytes(16));
try {
    txn(function ($db) use ($token) {
        if (vaultRow()) throw new Problem('保险库已启用。');
        $db->prepare('INSERT OR REPLACE INTO setup VALUES(1,?)')->execute([hash('sha256',$token)]);
    });
    echo "一次性初始化码：$token\n打开站点，输入此码并设置主密码。\n";
} catch (Problem $e) { fwrite(STDERR,$e->getMessage()."\n"); exit(1); }
