# Opens the built report in Word, fills the table of contents and page numbers, saves it,
# and exports a PDF of the Word version for checking. Run after scripts/build_docx.py.
#   pwsh scripts/finish_docx.ps1
$root = Split-Path -Parent $PSScriptRoot
$docx = Join-Path $root 'docs\report\report.docx'
if (-not (Test-Path $docx)) {
  Write-Error "Missing $docx. Run scripts/build_docx.py first."
  exit 1
}
$pdf = Join-Path $root 'docs\report\build\report-docx.pdf'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $d = $word.Documents.Open($docx)
  foreach ($toc in $d.TablesOfContents) { $toc.Update() }
  $d.Fields.Update() | Out-Null
  $d.Save()
  $d.SaveAs2($pdf, 17)   # 17 = PDF
  $pages = $d.ComputeStatistics(2)
  $d.Close(0)
  Write-Output "Word: TOC filled, $pages pages, PDF check copy at $pdf"
} finally {
  $word.Quit()
}
Copy-Item $docx (Join-Path $root 'submission\Rush-Hour-Report.docx') -Force
