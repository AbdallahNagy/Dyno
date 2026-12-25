namespace Dyno.Api.Tools.Agent;

public static class AgentFormXml
{
    /// <summary>Control class ids by the kind of column.</summary>
    public static string ClassId(string kind) => kind switch
    {
        "memo" => "{E0DECE4B-6FC8-4a8f-A065-082708572369}",
        "integer" => "{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}",
        "decimal" => "{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}",
        "money" => "{533B9E00-756B-4312-95A0-DC888637AC78}",
        "boolean" => "{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}",
        "datetime" => "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}",
        "choice" => "{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}",
        "lookup" => "{270BD3DB-D9AF-4782-9025-509E298DEC0A}",
        _ => "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}",
    };
}
