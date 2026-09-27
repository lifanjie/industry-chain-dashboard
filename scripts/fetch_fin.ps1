$ErrorActionPreference = "Continue"
$codes = @("300124","300024","002527","603915","000837","300718","300809","600580")
$out = @()
foreach ($c in $codes) {
    $url = "http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LICO_FN_CPD&columns=SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,YSTZ,SJLTZ,NOTICE_DATE&filter=(SECURITY_CODE%3D%22$c%22)&pageSize=16&sortColumns=REPORTDATE&sortTypes=-1"
    $tmp = Join-Path $env:TEMP ("fin_" + $c + ".json")
    & curl.exe -s --max-time 25 -A "Mozilla/5.0" $url -o $tmp
    if ($LASTEXITCODE -ne 0) { $out += "$c CURL_FAIL"; continue }
    $obj = Get-Content $tmp -Raw | ConvertFrom-Json
    if ($obj.success) {
        foreach ($d in $obj.result.data) {
            if ($d.REPORTDATE -match "2025-12-31|2026-03-31|2026-06-30") {
                $out += ("{0} {1} {2} rev={3} np={4} yoyRev={5} yoyNp={6}" -f $c, $d.SECURITY_NAME_ABBR, $d.REPORTDATE, $d.TOTAL_OPERATE_INCOME, $d.PARENT_NETPROFIT, $d.YSTZ, $d.SJLTZ)
            }
        }
    } else {
        $out += "$c API_FAIL"
    }
}
$out
