namespace Dyno.Api.Tests.Tools.ClassicWorkflows;

/// <summary>Writes small definitions the way the classic designer writes them.</summary>
internal static class DefinitionBuilder
{
    private const string Namespaces =
        "xmlns=\"http://schemas.microsoft.com/netfx/2009/xaml/activities\" "
        + "xmlns:mva=\"clr-namespace:Microsoft.VisualBasic.Activities;assembly=System.Activities\" "
        + "xmlns:mxs=\"clr-namespace:Microsoft.Xrm.Sdk;assembly=Microsoft.Xrm.Sdk, Version=9.0.0.0\" "
        + "xmlns:mxsw=\"clr-namespace:Microsoft.Xrm.Sdk.Workflow;assembly=Microsoft.Xrm.Sdk.Workflow, Version=9.0.0.0\" "
        + "xmlns:mxswa=\"clr-namespace:Microsoft.Xrm.Sdk.Workflow.Activities;assembly=Microsoft.Xrm.Sdk.Workflow, Version=9.0.0.0\" "
        + "xmlns:s=\"clr-namespace:System;assembly=mscorlib\" "
        + "xmlns:scg=\"clr-namespace:System.Collections.Generic;assembly=mscorlib\" "
        + "xmlns:sco=\"clr-namespace:System.Collections.ObjectModel;assembly=mscorlib\" "
        + "xmlns:srs=\"clr-namespace:System.Runtime.Serialization;assembly=System.Runtime.Serialization\" "
        + "xmlns:x=\"http://schemas.microsoft.com/winfx/2006/xaml\"";

    public static string Definition(string steps, string members = "") =>
        $"<Activity x:Class=\"XrmWorkflow00000000000000000000000000000000\" {Namespaces}><x:Members>"
        + "<x:Property Name=\"InputEntities\" Type=\"InArgument(scg:IDictionary(x:String, mxs:Entity))\" />"
        + "<x:Property Name=\"CreatedEntities\" Type=\"InArgument(scg:IDictionary(x:String, mxs:Entity))\" />"
        + $"{members}</x:Members><mxswa:Workflow>{steps}</mxswa:Workflow></Activity>";

    public static string Escape(string text) => System.Security.SecurityElement.Escape(text);

    /// <summary>The sequence the designer puts around a step, with its variables.</summary>
    public static string Step(string name, string content, params string[] variables) =>
        $"<Sequence DisplayName=\"{Escape(name)}\"><Sequence.Variables>"
        + string.Concat(variables.Select(v => v.StartsWith('<') ? v : $"<Variable x:TypeArguments=\"x:Object\" Name=\"{v}\" />"))
        + $"</Sequence.Variables>{content}</Sequence>";

    public static string Reference(string activity, string arguments, string properties = "", string display = "", string version = "9.0.0.0", string key = "") =>
        $"<mxswa:ActivityReference {(key.Length == 0 ? "" : $"x:Key=\"{key}\" ")}AssemblyQualifiedName=\"Microsoft.Crm.Workflow.Activities.{activity}, Microsoft.Crm.Workflow, Version={version}, "
        + $"Culture=neutral, PublicKeyToken=31bf3856ad364e35\" DisplayName=\"{(display.Length == 0 ? activity : Escape(display))}\">"
        + (arguments.Length == 0 ? "" : $"<mxswa:ActivityReference.Arguments>{arguments}</mxswa:ActivityReference.Arguments>")
        + (properties.Length == 0 ? "" : $"<mxswa:ActivityReference.Properties>{properties}</mxswa:ActivityReference.Properties>")
        + "</mxswa:ActivityReference>";

    public static string In(string key, string value, string type = "x:Object") =>
        $"<InArgument x:TypeArguments=\"{type}\" x:Key=\"{key}\">{Escape(value)}</InArgument>";

    public static string Out(string key, string variable, string type = "x:Object") =>
        $"<OutArgument x:TypeArguments=\"{type}\" x:Key=\"{key}\">[{variable}]</OutArgument>";

    public static string Activities(string content, string key = "Activities") =>
        $"<sco:Collection x:TypeArguments=\"Activity\" x:Key=\"{key}\">{content}</sco:Collection>";

    public static string Get(string column, string variable, string entity = "primaryEntity", string table = "account") =>
        $"<mxswa:GetEntityProperty Attribute=\"{column}\" Entity=\"[InputEntities(&quot;{entity}&quot;)]\" EntityName=\"{table}\" Value=\"[{variable}]\" />";

    public static string Expression(string op, string parameters, string variable, string type = "x:String") => Reference(
        "EvaluateExpression",
        In("ExpressionOperator", op, "x:String") + In("Parameters", $"[New Object() {{ {parameters} }}]", "s:Object[]")
        + $"<InArgument x:TypeArguments=\"s:Type\" x:Key=\"TargetType\"><mxswa:ReferenceLiteral x:TypeArguments=\"s:Type\" Value=\"{type}\" /></InArgument>"
        + Out("Result", variable));

    public static string Constant(string type, string value, string variable) =>
        Expression("CreateCrmType", $"Microsoft.Xrm.Sdk.Workflow.WorkflowPropertyType.{type}, {value}", variable);

    public static string Set(string column, string variable, string entity = "primaryEntity#Temp", string table = "account", string entities = "InputEntities") =>
        $"<mxswa:SetEntityProperty Attribute=\"{column}\" Entity=\"[{entities}(&quot;{entity}&quot;)]\" EntityName=\"{table}\" Value=\"[{variable}]\" />";

    public static string New(string entity, string table, string entities = "InputEntities") =>
        $"<Assign x:TypeArguments=\"mxs:Entity\" To=\"[{entities}(&quot;{entity}&quot;)]\" Value=\"[New Entity(&quot;{table}&quot;)]\" />";

    /// <summary>Gives the copy that an update fills in the id of the record itself.</summary>
    public const string Own =
        "<Assign x:TypeArguments=\"s:Guid\" To=\"[InputEntities(&quot;primaryEntity#Temp&quot;).Id]\" Value=\"[InputEntities(&quot;primaryEntity&quot;).Id]\" />";

    /// <summary>The save alone, for the columns that were set before it.</summary>
    public const string SaveOwn = "<mxswa:UpdateEntity DisplayName=\"UpdateEntity\" Entity=\"[InputEntities(&quot;primaryEntity#Temp&quot;)]\" EntityName=\"account\" />";

    /// <summary>An update of the primary record that sets one column to the value of <paramref name="variable"/>.</summary>
    public static string Update(string name, string compute, string variable, string column = "description", params string[] variables) => Step(
        name,
        New("primaryEntity#Temp", "account") + Own + compute + Set(column, variable)
        + $"<mxswa:UpdateEntity DisplayName=\"{Escape(name)}\" Entity=\"[InputEntities(&quot;primaryEntity#Temp&quot;)]\" EntityName=\"account\" />"
        + "<Persist />",
        [variable, .. variables]);

    public static string Text(string text, string variable) => Constant("String", $"\"{text}\", \"String\"", variable);

    /// <summary>An update that needs nothing else, to stand for any step.</summary>
    public static string Simple(int number) => Update($"UpdateStep{number}", Text("x", $"UpdateStep{number}_1"), $"UpdateStep{number}_1");

    public static string Test(string op, string operand, string? parameters, string result) => Reference(
        "EvaluateCondition",
        In("ConditionOperator", op, "x:String")
        + (parameters is null ? "<x:Null x:Key=\"Parameters\" />" : In("Parameters", $"[New Object() {{ {parameters} }}]", "s:Object[]"))
        + In("Operand", $"[{operand}]") + Out("Result", result, "x:Boolean"));

    public static string Branch(string name, string condition, string then, string otherwise = "<x:Null x:Key=\"Else\" />", string description = "<x:Null x:Key=\"Description\" />") => Reference(
        "ConditionBranch",
        In("Condition", condition, "x:Boolean"),
        Reference("Composite", "", Activities("", "Variables") + Activities(then), name, key: "Then") + otherwise + description,
        name);

    public static string Condition(string name, string content, string[]? variables = null, bool wait = false) => Reference(
        "ConditionSequence",
        In("Wait", wait ? "True" : "False", "x:Boolean"),
        "<sco:Collection x:TypeArguments=\"Variable\" x:Key=\"Variables\">"
        + string.Concat((variables ?? []).Select(v => v.StartsWith('<') ? v : $"<Variable x:TypeArguments=\"x:Object\" Name=\"{v}\" />"))
        + $"</sco:Collection>{Activities(content)}",
        name);

    public static string Duration(string variable, string parts) =>
        $"<Variable x:TypeArguments=\"mxsw:XrmTimeSpan\" Name=\"{variable}\"><Variable.Default><Literal x:TypeArguments=\"mxsw:XrmTimeSpan\"><mxsw:XrmTimeSpan {parts} /></Literal></Variable.Default></Variable>";

    public static string Argument(string name, string type, string direction = "Input", bool required = false, string description = "", bool target = false, string? table = null) =>
        $"<x:Property Name=\"{name}\" Type=\"{(direction == "Input" ? "In" : "Out")}Argument({type})\"><x:Property.Attributes>"
        + $"<mxsw:ArgumentRequiredAttribute Value=\"{required}\" /><mxsw:ArgumentTargetAttribute Value=\"{target}\" />"
        + $"<mxsw:ArgumentDescriptionAttribute Value=\"{description}\" /><mxsw:ArgumentDirectionAttribute Value=\"{direction}\" />"
        + $"<mxsw:ArgumentEntityAttribute Value=\"{table}\" /></x:Property.Attributes></x:Property>";
}
