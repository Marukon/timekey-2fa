<?php
declare(strict_types=1);

$https = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
$loopback = in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1','::1'], true)
    && preg_match('/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/iD', $_SERVER['HTTP_HOST'] ?? '');
header("Cache-Control: no-store");
header("Referrer-Policy: no-referrer");
header("X-Content-Type-Options: nosniff");
header("X-Frame-Options: DENY");
header("Cross-Origin-Resource-Policy: same-origin");
header("X-Permitted-Cross-Domain-Policies: none");
header("Permissions-Policy: camera=(), microphone=(), geolocation=()");
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
if (!$https && !$loopback) { http_response_code(403); exit('请使用 HTTPS 访问，或在本机通过 localhost 打开。'); }

function cookieOptions(): array {
    global $https;
    return ['path'=>rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\') . '/', 'httponly'=>true, 'samesite'=>'Strict','secure'=>(bool)$https];
}
function startVaultSession(): void {
    ini_set('session.use_strict_mode','1'); ini_set('session.use_only_cookies','1');
    session_name('xuhu_auth_sid'); session_set_cookie_params(cookieOptions());
    if (!session_start()) throw new Problem('PHP 会话目录不可写，请检查 session.save_path。',503);
    $_SESSION['csrf'] ??= bin2hex(random_bytes(24));
}
function clearAccess(): void {
    unset($_SESSION['share'],$_SESSION['active']);
    setcookie('xuhu_auth_key','',cookieOptions()+['expires'=>1]);
    session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(24));
}
function sessionKey(): ?string {
    if (!isset($_SESSION['share'])) return null;
    $part = base64_decode($_COOKIE['xuhu_auth_key'] ?? '',true);
    if (sessionRemaining()<=0 || $part === false || strlen($part)!==32) { clearAccess(); return null; }
    return base64_decode($_SESSION['share']) ^ $part;
}
function sessionRemaining(): int {
    $now=time();
    return min(900+($_SESSION['active'] ?? 0)-$now,43200+($_SESSION['issued'] ?? 0)-$now);
}
function grantAccess(string $key): void {
    session_regenerate_id(true); $part=random_bytes(32);
    $_SESSION = ['share'=>base64_encode($part ^ $key),'active'=>time(),'issued'=>time(),'csrf'=>bin2hex(random_bytes(24))];
    setcookie('xuhu_auth_key',base64_encode($part),cookieOptions());
}
