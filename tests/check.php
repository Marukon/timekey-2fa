<?php
declare(strict_types=1);
require dirname(__DIR__) . '/lib/operations.php';

putenv('XUHUAUTH_DATA_DIR='.sys_get_temp_dir().'/xuhuauth-test-'.bin2hex(random_bytes(6)));
function eq(mixed $actual, mixed $wanted): void {
    if ($actual !== $wanted) throw new LogicException('检查失败：'.json_encode([$actual,$wanted],JSON_UNESCAPED_UNICODE));
}
function failAs(callable $fn, int $status): void {
    try {$fn();} catch (Problem $e) {eq($e->status,$status); return;}
    throw new LogicException('预期请求被拒绝');
}
function base32Fixture(string $raw): string {
    $bits=implode('',array_map(fn($b)=>str_pad(decbin(ord($b)),8,'0',STR_PAD_LEFT),str_split($raw)));
    return implode('',array_map(fn($s)=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[bindec(str_pad($s,5,'0'))],str_split($bits,5)));
}
$ascii='12345678901234567890';
$a=['secret'=>base32Fixture($ascii),'type'=>'hotp','algorithm'=>'SHA1','digits'=>6,'period'=>30,'counter'=>0,'rev'=>1];
foreach (['755224','287082','359152','969429','338314','254676','287922','162583','399871','520489'] as $i=>$otp) {
    $a['counter']=$i; eq(otpAt($a,0)['code'],$otp);
}
$times=[59,1111111109,1111111111,1234567890,2000000000,20000000000];
$vectors=[
    'SHA1'=>[20,'94287082','07081804','14050471','89005924','69279037','65353130'],
    'SHA256'=>[32,'46119246','68084774','67062674','91819424','90698825','77737706'],
    'SHA512'=>[64,'90693936','25091201','99943326','93441116','38618901','47863826']
];
foreach ($vectors as $alg=>$v) {
    $a['type']='totp'; $a['algorithm']=$alg; $a['digits']=8;
    $a['secret']=normalizeSecret(base32Fixture(substr(str_repeat($ascii,4),0,$v[0])));
    foreach ($times as $i=>$t) eq(otpAt($a,$t)['code'],$v[$i+1]);
}
eq(normalizeSecret('my======'),'MY'); eq(secretBytes('MY'),'f');
foreach (['','MZ','AB01','A','MY=','MY!'] as $bad) failAs(fn()=>normalizeSecret($bad),422);
$token='fixture-init'; $pw='fixture-passphrase';
db()->prepare('INSERT INTO setup VALUES(1,?)')->execute([hash('sha256',$token)]);
failAs(fn()=>createVault('bad',$pw),403);
$key=createVault($token,$pw); failAs(fn()=>createVault($token,$pw),409);
failAs(fn()=>unlockVault('wrong','local'),403); eq(unlockVault($pw,'local'),$key);
for ($i=0;$i<8;$i++) failAs(fn()=>unlockVault('wrong','throttle'),403);
failAs(fn()=>unlockVault($pw,'throttle'),429);
mutate($key,function(&$v){editGroup($v,['name'=>'个人'],false);});
$g=array_values(vaultData($key)['groups'])[0];
$input=['name'=>'sample-user','issuer'=>'Example','secret'=>'JBSWY3DPEHPK3PXP','group'=>$g['id'],'type'=>'totp','algorithm'=>'SHA1','digits'=>6];
$public=mutate($key,fn(&$v)=>saveAccount($v,$input)); eq(array_key_exists('secret',$public),false);
$edit=array_merge($public,['secret'=>'','issuer'=>'Example 2']); mutate($key,fn(&$v)=>saveAccount($v,$edit));
failAs(fn()=>mutate($key,fn(&$v)=>saveAccount($v,$edit)),409);
mutate($key,function(&$v) use($g){editGroup($v,$g,true);});
$stored=account(vaultData($key),$public['id']); eq($stored['secret'],$input['secret']);eq($stored['group'],'');eq($stored['rev'],3);
eq(openVault(vaultRow()['box'],random_bytes(32)),false);
$legacy='otpauth://hotp/Lab:alice?secret='.$input['secret'].'&counter=4';
$new=array_merge($input,['type'=>'hotp','counter'=>4,'legacyUri'=>$legacy]);
$batch=['items'=>[$new,$new],'group'=>''];
eq(mutate($key,fn(&$v)=>importAccounts($v,$batch)),['added'=>1,'skipped'=>1]);
$entries=array_values(vaultData($key)['accounts']); $h=$entries[1];
eq(array_key_exists('legacyUri',publicAccount($h)),false);eq($h['legacyUri'],$legacy);
$batch['items']=[array_merge($new,['counter'=>0,'id'=>$public['id']])];
eq(mutate($key,fn(&$v)=>importAccounts($v,$batch)),['added'=>0,'skipped'=>1]);
eq(account(vaultData($key),$h['id'])['counter'],4);
$bad=['items'=>[array_merge($new,['name'=>'rollback']),array_merge($new,['secret'=>'!'])]];
failAs(fn()=>mutate($key,fn(&$v)=>importAccounts($v,$bad)),422);eq(count(vaultData($key)['accounts']),2);
$steam=array_merge($a,['type'=>'steamtotp','digits'=>5,'secret'=>base32Fixture($ascii),'algorithm'=>'SHA1','period'=>30]);
eq(otpAt($steam,0)['code'],'GG5F5');
eq(otpAt(array_merge($steam,['type'=>'totp','digits'=>6,'algorithm'=>'MD5']),0)['code'],'270976');
eq(ownerName(),'');db()->prepare('INSERT INTO owner VALUES(1,?)')->execute([validUsername('  测试者  ')]);
failAs(fn()=>unlockVault($pw,'local'),403); failAs(fn()=>unlockVault($pw,'local','其他人'),403);
eq(unlockVault($pw,'local','测试者'),$key);
$vault=vaultData($key);$records=array_values($vault['accounts']);$refs=array_map(fn($a)=>['id'=>$a['id'],'rev'=>$a['rev']],$records);
editGroup($vault,['name'=>'档案'],false);$dest=array_key_last($vault['groups']);
$stale=$refs;$stale[1]['rev']++;failAs(function()use(&$vault,$stale,$dest){moveAccounts($vault,['refs'=>$stale,'group'=>$dest]);},409);
eq($vault['accounts'][$refs[0]['id']]['group'],'');eq(moveAccounts($vault,['refs'=>$refs,'group'=>$dest]),['moved'=>2]);
$refs=array_map(fn($r)=>['id'=>$r['id'],'rev'=>$r['rev']+1],$refs);
$doc=exportAccounts($vault,$refs);eq($doc['app'],'TimeKey 2FA');eq(count($doc['data']),2);eq($doc['data'][1]['counter'],4);
$before=$vault['accounts'];$order=array_reverse(array_keys($before));eq(reorderAccounts($vault,['ids'=>$order,'orderRev'=>0]),['orderRev'=>1]);
eq(array_keys($vault['accounts']),$order);foreach($before as $id=>$entry)eq($vault['accounts'][$id],$entry);
failAs(function()use(&$vault,$order){reorderAccounts($vault,['ids'=>$order,'orderRev'=>0]);},409);
failAs(function()use(&$vault,$order){reorderAccounts($vault,['ids'=>[$order[0],$order[0]],'orderRev'=>1]);},409);
eq(array_keys($vault['accounts']),$order);eq($vault['orderRev'],1);
eq($doc['data'][1]['icon'],'');eq($doc['data'][1]['icon_file'],null);
eq($doc['data'][0]['timekey_group'],'档案');eq($doc['data'][0]['secret'],$input['secret']);
$restored=['accounts'=>[],'groups'=>[]];importAccounts($restored,['items'=>[array_merge($new,['sourceGroup'=>'档案'])],'group'=>'@source']);
eq(array_values($restored['groups'])[0]['name'],'档案');eq(array_values($restored['accounts'])[0]['group'],array_key_first($restored['groups']));
eq(count(visibleCodes($vault,[$refs[0]['id']])['codes']),1);
assertPrivateDir(getenv('XUHUAUTH_DATA_DIR'),dirname(__DIR__).'/public');
$probe=getenv('XUHUAUTH_DATA_DIR').'/public';mkdir($probe);mkdir($probe.'/nested');
foreach([$probe,$probe.'/nested'] as $inside) failAs(fn()=>assertPrivateDir($inside,$probe),503);
db()->prepare('INSERT OR REPLACE INTO auth_budget VALUES(1,?,32)')->execute([time()]);failAs(fn()=>unlockVault($pw,'fresh-ip','测试者'),429);
$_SERVER['HTTPS']='on'; $_SERVER['SCRIPT_NAME']='/api.php';
require dirname(__DIR__) . '/lib/http.php';
session_save_path(getenv('XUHUAUTH_DATA_DIR')); startVaultSession(); grantAccess($key);
$_COOKIE['xuhu_auth_key']=base64_encode($key ^ base64_decode($_SESSION['share']));
eq(sessionKey(),$key); $csrf=$_SESSION['csrf']; $_SESSION['active']=time()-900;
eq(sessionKey(),null); eq(isset($_SESSION['share']),false); eq($csrf===$_SESSION['csrf'],false);
grantAccess($key);$_COOKIE['xuhu_auth_key']=base64_encode($key ^ base64_decode($_SESSION['share']));$_SESSION['issued']=time()-43200;
eq(sessionKey(),null);
echo "通过：OTP 标准向量、Steam、MD5、批量去重与回滚、旧库兼容、用户名校验、加密存取和会话检查。\n";
