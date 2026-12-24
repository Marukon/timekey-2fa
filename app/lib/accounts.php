<?php
declare(strict_types=1);
require_once __DIR__ . '/vault.php';

function field(mixed $value, int $max, string $label, bool $required = true): string {
    if (!is_string($value)) throw new Problem("请检查{$label}。");
    $value = trim($value);
    if (($required && $value === '') || strlen($value) > $max || preg_match('/[[:cntrl:]]/', $value)) throw new Problem("请检查{$label}。");
    return $value;
}
function integer(mixed $v, int $min, int $max, string $label): int {
    if (!is_int($v) || $v < $min || $v > $max) throw new Problem("{$label}超出范围。");
    return $v;
}
function normalizeSecret(mixed $in): string {
    $s = strtoupper(preg_replace('/[\s-]+/', '', field($in, 1024, 'Base32 密钥')));
    if (!preg_match('/^([A-Z2-7]+)(={0,6})$/D', $s, $m)) throw new Problem('密钥须使用 Base32 字母 A–Z 和数字 2–7。');
    $s = $m[1]; $rem = strlen($s) % 8;
    if (!in_array($rem,[0,2,4,5,7],true) || ($m[2] !== '' && strlen($m[2]) !== (8-$rem)%8)) throw new Problem('Base32 密钥长度或填充无效。');
    if ($rem && (strpos('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', substr($s,-1)) & ((1 << (($rem*5)%8))-1))) throw new Problem('Base32 末尾填充位无效。');
    return $s;
}
function secretBytes(string $s): string {
    $bits = 0; $buf = 0; $out = '';
    foreach (str_split($s) as $ch) {
        $buf = ($buf << 5) | strpos('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', $ch); $bits += 5;
        if ($bits >= 8) { $bits -= 8; $out .= chr($buf >> $bits); $buf &= (1 << $bits)-1; }
    }
    return $out;
}
function otpAt(array $a, int $now): array {
    $timed = $a['type'] !== 'hotp';
    $n = $timed ? intdiv($now, $a['period']) : $a['counter'];
    $digest = hash_hmac(strtolower($a['algorithm']), pack('N2', $n >> 32, $n & 0xffffffff), secretBytes($a['secret']), true);
    $offset = ord(substr($digest,-1)) & 15;
    // OTPHP's four byte shifts: missing low-order bytes of a short MD5 digest contribute zero.
    $number = unpack('N', str_pad(substr($digest,$offset,4),4,"\0"))[1] & 0x7fffffff;
    if ($a['type']==='steamtotp') {
        $alphabet='23456789BCDFGHJKMNPQRTVWXY'; $code='';
        for ($i=0;$i<5;$i++) { $code.=$alphabet[$number % 26]; $number=intdiv($number,26); }
    } else $code=str_pad((string)($a['digits']>=10 ? $number : $number % (10 ** $a['digits'])), $a['digits'], '0', STR_PAD_LEFT);
    return ['code'=>$code,
        'now'=>$now,'expires'=>$timed ? ($n+1)*$a['period'] : null,'rev'=>$a['rev']];
}
function checkGroup(array $v, string $gid): void {
    if ($gid !== '' && !isset($v['groups'][$gid])) throw new Problem('该分组已被移除，请刷新。',409);
}
function publicAccount(array $a): array {
    return array_intersect_key($a,array_flip(['id','issuer','name','group','type','algorithm','digits','period','counter','icon','rev']));
}
function account(array $v, mixed $id): array {
    if (!is_string($id) || !isset($v['accounts'][$id])) throw new Problem('账号已不存在。',404);
    return $v['accounts'][$id];
}
function matchRev(array $entry, array $in): void {
    if ($entry['rev'] !== ($in['rev'] ?? null)) throw new Problem('内容已在其他窗口更新，请刷新后重试。',409);
}
function iconData(mixed $icon): string {
    if ($icon === '') return '';
    if (!is_string($icon) || strlen($icon)>50000 || !str_starts_with($icon,'data:image/png;base64,')) throw new Problem('图标格式无效。');
    $b = base64_decode(substr($icon,22),true); $info = $b === false ? false : @getimagesizefromstring($b);
    if (!$info || $info[2] !== IMAGETYPE_PNG || max($info[0],$info[1])>96) throw new Problem('图标尺寸或格式无效。');
    return $icon;
}
function saveAccount(array &$v, array $in): array {
    $old = null; $id = $in['id'] ?? '';
    if ($id !== '') { $old = account($v,$id); matchRev($old,$in); } else $id = bin2hex(random_bytes(12));
    $issuer = field($in['issuer'] ?? '',240,'服务名称',false);
    $name = field($in['name'] ?? '',320,'账号名称');
    $group = field($in['group'] ?? '',40,'分组',false); checkGroup($v,$group);
    $type=$in['type'] ?? ''; $algorithm=$in['algorithm'] ?? ''; $digits=$in['digits'] ?? 0;
    if (!in_array($type,['totp','hotp','steamtotp'],true) || !in_array($algorithm,['SHA1','SHA256','SHA512','MD5'],true)) throw new Problem('不支持该验证码参数。');
    integer($digits,1,10,'位数');
    $period = integer($in['period'] ?? 30,1,3600,'周期');
    $counter = integer($in['counter'] ?? 0,0,9007199254740991,'计数器');
    // An already issued HOTP value must not become available again through an ordinary edit.
    if ($old && $old['type']==='hotp' && $type==='hotp' && $counter < $old['counter'])
        throw new Problem('HOTP 计数器不能回退，请刷新账号后重试。',409);
    if ($type==='steamtotp' && ($algorithm!=='SHA1' || $digits!==5 || $period!==30)) throw new Problem('Steam Guard 使用 SHA1、5 位字符和 30 秒周期。');
    $secret = $old && ($in['secret'] ?? '') === '' ? $old['secret'] : normalizeSecret($in['secret'] ?? '');
    $icon = iconData($in['icon'] ?? '');
    $rev = ($old['rev'] ?? 0) + 1;
    $a = compact('id','issuer','name','group','type','algorithm','digits','period','counter','secret','icon','rev');
    if ($old && isset($old['legacyUri']) && importIdentity($a)===importIdentity($old) && $counter===$old['counter']) $a['legacyUri']=$old['legacyUri'];
    $v['accounts'][$id]=$a;
    return publicAccount($a);
}
function importIdentity(array $a): string {
    return json_encode([$a['issuer'],$a['name'],$a['secret'],$a['type'],$a['algorithm'],$a['digits'],
        $a['type']==='hotp' ? null : $a['period']],JSON_THROW_ON_ERROR);
}
function importAccounts(array &$v, array $in): array {
    $items=$in['items'] ?? null;
    if (!is_array($items) || !array_is_list($items) || !$items || count($items)>1000) throw new Problem('每次请选择 1–1000 个账号。');
    $group=field($in['group'] ?? '',40,'分组',false); if($group!=='@source')checkGroup($v,$group);
    $seen=[]; $added=0;
    foreach ($v['accounts'] as $a) $seen[importIdentity($a)]=true;
    foreach ($items as $i=>$item) {
        if (!is_array($item)) throw new Problem('账号记录无效。');
        unset($item['id'],$item['rev']); $item['group']=$group==='@source'?'':$group;
        try { $saved=saveAccount($v,$item); }
        catch (Problem $e) { throw new Problem('所选第 '.($i+1).' 项：'.$e->getMessage(),$e->status); }
        $id=$saved['id']; $identity=importIdentity($v['accounts'][$id]);
        if (isset($item['legacyUri']) && is_string($item['legacyUri']) && strlen($item['legacyUri'])<=8192 && str_starts_with(strtolower($item['legacyUri']),'otpauth://'))
            $v['accounts'][$id]['legacyUri']=$item['legacyUri'];
        if (isset($seen[$identity])) unset($v['accounts'][$id]);
        else {
            if ($group==='@source' && ($source=field($item['sourceGroup'] ?? '',100,'来源分组',false))!=='') {
                $gid=null;foreach($v['groups'] as $g)if(strcasecmp($g['name'],$source)===0){$gid=$g['id'];break;}
                if($gid===null){editGroup($v,['name'=>$source],false);$gid=array_key_last($v['groups']);}
                $v['accounts'][$id]['group']=$gid;
            }
            $seen[$identity]=true; $added++;
        }
    }
    return ['added'=>$added,'skipped'=>count($items)-$added];
}
function editGroup(array &$v, array $in, bool $delete): void {
    $id = $in['id'] ?? '';
    if ($id !== '' || $delete) {
        if (!is_string($id) || !isset($v['groups'][$id])) throw new Problem('分组已不存在。',404);
        matchRev($v['groups'][$id],$in);
    }
    if ($delete) {
        unset($v['groups'][$id]);
        foreach ($v['accounts'] as &$a) if ($a['group'] === $id) { $a['group']=''; $a['rev']++; }
        return;
    }
    $name = field($in['name'] ?? '',100,'分组名称');
    if (in_array($name,['全部','未分组'],true)) throw new Problem('该名称已用于系统分组。');
    foreach ($v['groups'] as $g) if ($g['id'] !== $id && strcasecmp($name, $g['name'])===0) throw new Problem('已有同名分组。');
    if ($id === '') $id=bin2hex(random_bytes(12));
    $v['groups'][$id] = ['id'=>$id,'name'=>$name,'rev'=>($v['groups'][$id]['rev'] ?? 0)+1];
}
