$ErrorActionPreference = "Continue"
$codes = @("300124","300024","002527","603915","000837","300718","300809","600580")

Write-Output "===== FINANCIALS ====="
foreach ($c in $codes) {
    $url = "http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_LICO_FN_CPD&columns=SECURITY_CODE,SECURITY_NAME_ABBR,REPORTDATE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,YSTZ,SJLTZ,NOTICE_DATE&filter=(SECURITY_CODE%3D%22$c%22)&pageSize=10&sortColumns=REPORTDATE&sortTypes=-1"
    $tmp = Join-Path $env:TEMP ("fin_" + $c + ".json")
    & curl.exe -s --max-time 25 -A "Mozilla/5.0" $url -o $tmp
    $obj = Get-Content $tmp -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($obj.success) {
        foreach ($d in $obj.result.data) {
            if ($d.REPORTDATE -match "2025-12-31|2026-03-31|2026-06-30") {
                Write-Output ("{0} {1} {2} rev={3:N2} np={4:N2} yoyRev={5} yoyNp={6}" -f $c, $d.SECURITY_NAME_ABBR, $d.REPORTDATE.Substring(0,10), ([double]$d.TOTAL_OPERATE_INCOME/1e8), ([double]$d.PARENT_NETPROFIT/1e8), $d.YSTZ, $d.SJLTZ)
            }
        }
    } else { Write-Output "$c API_FAIL" }
}

Write-Output "===== QUOTES (mktcap 亿) ====="
foreach ($c in $codes) {
    $u = "http://qt.gtimg.cn/q=" + $c
    $raw = (& curl.exe -s --max-time 15 -A "Mozilla/5.0" $u) -join ""
    $parts = $raw -split "~"
    if ($parts.Count -gt 50) {
        $name = $parts[1]; $price = $parts[3]; $chgPct = $parts[32]; $date = $parts[30]; $floatMc = $parts[44]; $totMc = $parts[45]
        Write-Output ("{0} {1} price={2} chg%={3} date={4} floatMC={5} totalMC={6}" -f $c, $name, $price, $chgPct, $date, $floatMc, $totMc)
    } else { Write-Output "$c QUOTE_FAIL len=$($parts.Count)" }
}

Write-Output "===== H1 2026 FORECAST (业绩预告) ====="
foreach ($c in $codes) {
    $url = "http://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_PUBLIC_OP_NEWPREDICT&columns=ALL&filter=(SECURITY_CODE%3D%22$c%22)&pageSize=10&sortColumns=NOTICE_DATE&sortTypes=-1"
    $tmp = Join-Path $env:TEMP ("pred_" + $c + ".json")
    & curl.exe -s --max-time 25 -A "Mozilla/5.0" $url -o $tmp
    $obj = Get-Content $tmp -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($obj.success -and $obj.result) {
        foreach ($d in $obj.result.data) {
            $rd = $d.REPORT_DATE
            if ($rd -match "2026") {
                Write-Output ("{0} pred: report={1} type={2} range={3}~{4} yoy={5} notice={6}" -f $c, $rd.Substring(0,10), $d.PREDICT_TYPE, $d.PREDICT_FINANCE_MIN, $d.PREDICT_FINANCE_MAX, $d.PREDICT_FINANCE_YOY, $d.NOTICE_DATE)
            }
        }
    } else { Write-Output "$c no_predict_data" }
}
