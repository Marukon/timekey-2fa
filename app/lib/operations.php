<?php
declare(strict_types=1);
require_once __DIR__.'/accounts.php';

function selectedAccounts(array $vault, mixed $refs): array {
    if (!is_array($refs) || !array_is_list($refs) || !$refs || count($refs)>1000) throw new Problem('每次请选择 1–1000 个账号。');
    $selected=[];
    foreach ($refs as $ref) {
        if (!is_array($ref)) throw new Problem('请选择有效账号。');
        $a=account($vault,$ref['id'] ?? null); matchRev($a,$ref);
        $selected[$a['id']]=$a;
    }
    return $selected;
}
function moveAccounts(array &$vault,array $in): array {
    $group=field($in['group'] ?? null,40,'目标分组',false); checkGroup($vault,$group);
    $rows=selectedAccounts($vault,$in['refs'] ?? null); $count=0;
    foreach($rows as $id=>$a) if ($a['group']!==$group) {
        $vault['accounts'][$id]['group']=$group; ++$vault['accounts'][$id]['rev']; ++$count;
    }
    return ['moved'=>$count];
}
function reorderAccounts(array &$vault,array $in): array { return reorderEntries($vault,$in,'accounts'); }
function reorderEntries(array &$vault,array $in,string $collection): array {
    [$revKey,$label]=$collection==='groups'?['groupOrderRev','分组']:['orderRev','账号'];
    $revision=$vault[$revKey] ?? 0;
    if (($in['orderRev'] ?? null)!==$revision) throw new Problem($label.'顺序已在其他页面修改，请按最新顺序重试。',409);
    $ids=$in['ids'] ?? null;
    if (!is_array($ids)||!array_is_list($ids)) throw new Problem($label.'顺序格式无效。');
    if (count($ids)!==count($vault[$collection])) throw new Problem($label.'列表已更新，请重试。',409);
    $ordered=[];
    foreach($ids as $id){
        if(!is_string($id)||!isset($vault[$collection][$id])||isset($ordered[$id])) throw new Problem($label.'列表已更新，请重试。',409);
        $ordered[$id]=$vault[$collection][$id];
    }
    $vault[$collection]=$ordered;
    return ['orderRev'=>$vault[$revKey]=$revision+1];
}
function exportAccounts(array $vault,mixed $refs): array {
    $data=[];
    foreach(selectedAccounts($vault,$refs) as $a) {
        $hot=$a['type']==='hotp'; $hasIcon=$a['icon']!=='';
        $label=rawurlencode(($a['issuer']!==''?$a['issuer'].':':'').$a['name']);
        $params=['secret'=>$a['secret'],'algorithm'=>$a['algorithm'],'digits'=>$a['digits']];
        if ($a['issuer']!=='') $params['issuer']=$a['issuer'];
        $params[$hot?'counter':'period']=$hot?$a['counter']:$a['period'];
        $uri='otpauth://'.($a['type']==='steamtotp'?'steam':$a['type']).'/'.$label.'?'.http_build_query($params,'','&',PHP_QUERY_RFC3986);
        $data[]=['otp_type'=>$a['type'],'account'=>$a['name'],'service'=>$a['issuer'],'secret'=>$a['secret'],
          'algorithm'=>strtolower($a['algorithm']),'digits'=>$a['digits'],'period'=>$hot?null:$a['period'],'counter'=>$hot?$a['counter']:null,
          'icon'=>$hasIcon?$a['id'].'.png':'','icon_mime'=>$hasIcon?'image/png':null,'icon_file'=>$hasIcon?substr($a['icon'],22):null,
          'legacy_uri'=>$uri,'timekey_group'=>$vault['groups'][$a['group']]['name'] ?? ''];
    }
    return ['app'=>'TimeKey 2FA','schema'=>1,'datetime'=>gmdate('c'),'data'=>$data];
}
function visibleCodes(array $vault,mixed $ids): array {
    if (!is_array($ids)||!array_is_list($ids)||count($ids)>100) throw new Problem('每次最多读取 100 个验证码。');
    $now=microtime(true);$entries=[];
    foreach($ids as $id){$a=account($vault,$id);$entries[$id]=otpAt($a,(int)$now);}
    return ['now'=>$now,'codes'=>$entries];
}
