<?php
declare(strict_types=1);
// Run: php app/bin/security-smoke.php (no database or secrets required).
require dirname(__DIR__) . '/lib/accounts.php';
function check(bool $ok, string $message): void {
    if (!$ok) { fwrite(STDERR, "FAIL: $message\n"); exit(1); }
}
// RFC 4226 Appendix D: counter 0 with ASCII key 12345678901234567890.
$key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
$account = ['id'=>'test','issuer'=>'Example','name'=>'user','group'=>'','type'=>'hotp',
    'algorithm'=>'SHA1','digits'=>6,'period'=>30,'counter'=>0,'secret'=>$key,'icon'=>'','rev'=>1];
check(otpAt($account, 0)['code']==='755224', 'RFC 4226 HOTP counter 0');
$vault = ['groups'=>[], 'accounts'=>['test'=>$account]];
$input = $account;
$input['counter'] = 1;
$input['rev'] = 1;
saveAccount($vault, $input);
check($vault['accounts']['test']['counter']===1, 'counter increment');
$input['rev'] = 2;
$input['counter'] = 0;
try {
    saveAccount($vault, $input);
    check(false, 'rollback must be rejected');
} catch (Problem $e) {
    check($e->status===409, 'rollback must return conflict');
}
check($vault['accounts']['test']['counter']===1, 'rollback leaves vault unchanged');
echo "Security smoke checks passed.\n";
