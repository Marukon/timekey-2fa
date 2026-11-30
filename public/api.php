<?php
declare(strict_types=1);
require dirname(__DIR__) . '/app/lib/http.php';
require dirname(__DIR__) . '/app/lib/operations.php';
header('Content-Type: application/json; charset=utf-8');
ini_set('display_errors','0');

function dispatch(): array {
    if (PHP_INT_SIZE < 8 || !extension_loaded('sodium') || !in_array('sqlite',PDO::getAvailableDrivers(),true))
        throw new Problem('服务器需要 64 位 PHP、sodium 和 pdo_sqlite。',503);
    startVaultSession();
    $key=sessionKey(); $method=$_SERVER['REQUEST_METHOD'];
    if ($method==='GET') {
        $state=['ready'=>vaultReady(),'named'=>ownerName()!=='','open'=>$key!==null,'csrf'=>$_SESSION['csrf']];
        if (($_GET['status'] ?? '')==='1') { $state['open']=false;return $state; }
        if ($key!==null) {
            $state['idleRemaining']=max(1,sessionRemaining());
            $state['absoluteRemaining']=max(1,43200+$_SESSION['issued']-time());
            $state['username']=ownerName();
            try { $v=vaultData($key); }
            catch (Problem $e) {
                if ($e->status!==401) throw $e;
                clearAccess();
                return ['ready'=>$state['ready'],'named'=>$state['named'],'open'=>false,'csrf'=>$_SESSION['csrf']];
            }
            $state['orderRev']=$v['orderRev'] ?? 0;
            $state['groupOrderRev']=$v['groupOrderRev'] ?? 0;
            $state['groups']=array_values($v['groups']);
            $state['accounts']=array_values(array_map('publicAccount',$v['accounts']));
        }
        return $state;
    }
    if ($method!=='POST') throw new Problem('不支持该请求。',405);
    if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) throw new Problem('需要 JSON 请求。',415);
    if (!hash_equals($_SESSION['csrf'],$_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) throw new Problem('页面会话已更新，请刷新。',$key===null ? 401 : 409);
    $limit=$key!==null && ($_GET['batch'] ?? '')==='1' ? 8*1024*1024 : 90000;
    $raw=file_get_contents('php://input',false,null,0,$limit+1);
    if (strlen($raw)>$limit) throw new Problem('所选账号数据过大，请分批导入。',413);
    try { $in=json_decode($raw,true,8,JSON_THROW_ON_ERROR); } catch (JsonException) { throw new Problem('请求格式无效。',400); }
    if (!is_array($in) || !is_string($in['action'] ?? null)) throw new Problem('请求格式无效。',400);
    $action=$in['action'];
    if ($action==='setup' || $action==='unlock') {
        $pw=$in['password'] ?? ''; $token=$in['token'] ?? '';
        if (!is_string($pw) || !is_string($token)) throw new Problem('输入无效。');
        $name=$in['username'] ?? '';
        if (!is_string($name)) throw new Problem('请输入用户名。');
        grantAccess($action==='setup' ? createVault($token,$pw,validUsername($name)) : unlockVault($pw,$_SERVER['REMOTE_ADDR'],$name));
        return ['csrf'=>$_SESSION['csrf']];
    }
    if ($action==='lock') { clearAccess(); return ['csrf'=>$_SESSION['csrf'],'named'=>ownerName()!=='']; }
    if ($key===null) throw new Problem('保险库已锁定，请重新解锁。',401);
    if (!in_array($action,['tick','codes'],true)) $_SESSION['active']=time();
    if ($action==='codes') return visibleCodes(vaultData($key),$in['ids'] ?? null);
    if ($action==='export') {
        $pw=$in['password'] ?? null;
        if (!is_string($pw)) throw new Problem('请输入主密码。');
        $confirmed=unlockVault($pw,$_SERVER['REMOTE_ADDR'],ownerName());
        if (!hash_equals($key,$confirmed)) throw new Problem('请重新解锁。',401);
        return exportAccounts(vaultData($key),$in['refs'] ?? null);
    }
    if ($action==='owner.set') {
        $name=validUsername($in['username'] ?? null);
        txn(function($db) use ($name,$key) {
            vaultData($key);
            if (ownerName()!=='') throw new Problem('登录用户名已设置。',409);
            $db->prepare('INSERT INTO owner VALUES(1,?)')->execute([$name]);
        });
        return ['named'=>true];
    }
    if ($action==='code' || $action==='tick') {
        $a=account(vaultData($key),$in['id'] ?? null);
        $now=microtime(true);
        return array_replace(otpAt($a,(int)$now), ['now'=>$now]);
    }
    return mutate($key,function (&$v) use ($in,$action) {
        switch($action) {
            case 'import': return importAccounts($v,$in);
            case 'move': return moveAccounts($v,$in);
            case 'reorder': return reorderAccounts($v,$in);
            case 'group.reorder': return reorderEntries($v,$in,'groups');
            case 'save': return ['account'=>saveAccount($v,$in)];
            case 'remove':
                $a=account($v,$in['id'] ?? null); matchRev($a,$in);
                unset($v['accounts'][$a['id']]); break;
            case 'next':
                $a=account($v,$in['id'] ?? null); matchRev($a,$in);
                if ($a['type']!=='hotp' || $a['counter']>=9007199254740991) throw new Problem('计数器无法递增。');
                $a['counter']++; $a['rev']++; unset($a['legacyUri']); $v['accounts'][$a['id']]=$a;
                return otpAt($a,time())+['counter'=>$a['counter']];
            case 'group.save': case 'group.remove': editGroup($v,$in,$action==='group.remove'); break;
            default: throw new Problem('未知操作。',404);
        }
        return [];
    });
}
try { echo json_encode(dispatch(),JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR); }
catch (Problem $e) { http_response_code($e->status); echo json_encode(['error'=>$e->getMessage()],JSON_UNESCAPED_UNICODE); }
catch (Throwable $e) { http_response_code(500); error_log('TimeKey 2FA: '.get_class($e).' in '.basename($e->getFile()).':'.$e->getLine()); echo '{"error":"服务器无法读取或保存保险库，请检查数据目录权限和服务器日志。"}'; }
