param(
    [string]$DatasetDirectory = (Join-Path $PSScriptRoot '..\SAI db\export_xml_bd_sia'),
    [string]$OutputPath = (Join-Path ([System.IO.Path]::GetTempPath()) 'sia-dataset-inventory.json')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Xml.Linq

function Add-Count($Table, [string]$Key, [long]$Amount = 1) {
    if (-not $Table.ContainsKey($Key)) { $Table[$Key] = [long]0 }
    $Table[$Key] += $Amount
}

$results = @()
foreach ($file in Get-ChildItem -LiteralPath $DatasetDirectory -Filter '*.xml' -File | Sort-Object Name) {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $settings = [System.Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
    $settings.IgnoreComments = $true
    $settings.IgnoreWhitespace = $true
    $reader = [System.Xml.XmlReader]::Create($file.FullName, $settings)
    $rootName = $null
    $rootAttributes = @{}
    $rootNamespace = ''
    $records = @{}
    $entityRecordCounts = @{}
    $elementCounts = @{}
    $pathPresence = @{}
    $pathOccurrences = @{}
    $attributeCounts = @{}
    $fieldValues = @{}
    $examples = @{}

    try {
        while ($reader.Read()) {
            if ($reader.NodeType -eq [System.Xml.XmlNodeType]::Element -and $reader.Depth -eq 0) {
                $rootName = $reader.LocalName
                $rootNamespace = $reader.NamespaceURI
                if ($reader.HasAttributes) {
                    while ($reader.MoveToNextAttribute()) { $rootAttributes[$reader.Name] = $reader.Value }
                    $reader.MoveToElement()
                }
                break
            }
        }

        while ($reader.Read()) {
            if ($reader.NodeType -ne [System.Xml.XmlNodeType]::Element -or $reader.Depth -ne 1) { continue }
            $topName = $reader.LocalName
            Add-Count $records $topName
            if ($topName -ne 'Situation') { Add-Count $entityRecordCounts $topName }
            if ($reader.IsEmptyElement) { continue }

            $subtree = $reader.ReadSubtree()
            try { $record = [System.Xml.Linq.XElement]::Load($subtree, [System.Xml.Linq.LoadOptions]::None) }
            finally { $subtree.Dispose() }

            $recordPaths = @{}
            foreach ($node in $record.DescendantsAndSelf()) {
                $names = [System.Collections.Generic.List[string]]::new()
                $cursor = $node
                while ($null -ne $cursor) {
                    $names.Insert(0, $cursor.Name.LocalName)
                    if ([object]::ReferenceEquals($cursor, $record)) { break }
                    $cursor = $cursor.Parent
                }
                $path = $topName + '/' + ($names -join '/')
                Add-Count $elementCounts $node.Name.LocalName
                Add-Count $recordPaths $path
                if ($node.Parent -and $node.Parent.Name.LocalName.EndsWith('S') -and $node.Attribute('pk')) {
                    Add-Count $entityRecordCounts $node.Name.LocalName
                }
                foreach ($attribute in $node.Attributes()) {
                    Add-Count $attributeCounts ($node.Name.LocalName + '/@' + $attribute.Name.LocalName)
                }
                if (-not $node.HasElements) {
                    $value = $node.Value.Trim()
                    if ($value.Length -gt 0) {
                        $field = $node.Name.LocalName
                        if (-not $fieldValues.ContainsKey($field)) { $fieldValues[$field] = @{ values = @{}; notStoredValueOccurrences = 0; total = 0 } }
                        $bucket = $fieldValues[$field]
                        $bucket.total++
                        if ($bucket.values.ContainsKey($value)) { $bucket.values[$value]++ }
                        elseif ($bucket.values.Count -lt 400) { $bucket.values[$value] = 1 }
                        else { $bucket.notStoredValueOccurrences++ }
                    }
                }
            }
            foreach ($entry in $recordPaths.GetEnumerator()) {
                Add-Count $pathPresence $entry.Key
                Add-Count $pathOccurrences $entry.Key $entry.Value
            }

            if ($topName -ne 'Situation' -and $record.Value -match '(?i)LFMT|LFMU|R191') {
                $identity = @($record.DescendantsAndSelf() | Where-Object { $_.Name.LocalName -match 'Uid|Code|Id|Name|Nom' } | ForEach-Object { $_.Name.LocalName + '=' + $_.Value.Trim() } | Where-Object { $_.Length -gt 1 } | Select-Object -First 12)
                $signature = $topName + ': ' + ($identity -join '; ')
                if (-not $examples.ContainsKey($signature) -and $examples.Count -lt 1000) {
                    $exampleXml = $record.ToString([System.Xml.Linq.SaveOptions]::DisableFormatting)
                    $examples[$signature] = $exampleXml.Substring(0, [Math]::Min(4000, $exampleXml.Length))
                }
            }
            $record = $null
        }
    }
    finally { $reader.Dispose() }

    $timer.Stop()
    $results += [ordered]@{
        file = $file.Name
        bytes = $file.Length
        root = $rootName
        rootNamespace = $rootNamespace
        rootAttributes = $rootAttributes
        elapsedSeconds = [Math]::Round($timer.Elapsed.TotalSeconds, 3)
        topLevelRecordCounts = $records
        entityRecordCounts = $entityRecordCounts
        elementCounts = $elementCounts
        pathRecordPresenceCounts = $pathPresence
        pathOccurrenceCounts = $pathOccurrences
        attributeCounts = $attributeCounts
        fieldValueSummary = $fieldValues
        representativeExamples = $examples
    }
}

$results | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $OutputPath -Encoding UTF8
Write-Output "Wrote inventory: $OutputPath"
foreach ($result in $results) {
    $total = ($result.entityRecordCounts.Values | Measure-Object -Sum).Sum
    Write-Output ("{0}: {1} bytes; root {2}; object records {3}; {4}s" -f $result.file, $result.bytes, $result.root, $total, $result.elapsedSeconds)
}
