using System.Security;
using Dyno.Api.Tools.WorkflowActivities;
using Xunit;

namespace Dyno.Api.Tests.Tools.WorkflowActivities;

public sealed class WorkflowActivityMatchingTests
{
    private const string Type = "Contoso.Steps.Config.ServiceConfiguration";

    internal static string ProcessXaml(string displayName, string assemblyQualifiedName) => $"""
        <Activity x:Class="XrmWorkflow00000000000000000000000000000000" xmlns="http://schemas.microsoft.com/netfx/2009/xaml/activities" xmlns:mxswa="clr-namespace:Microsoft.Xrm.Sdk.Workflow.Activities;assembly=Microsoft.Xrm.Sdk.Workflow, Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
          <x:Members>
            <x:Property Name="InputEntities" Type="InArgument(scg:IDictionary(x:String, mxs:Entity))" />
          </x:Members>
          <mxswa:Workflow>
            <mxswa:ActivityReference AssemblyQualifiedName="Microsoft.Crm.Workflow.Activities.StepComposite, Microsoft.Crm.Workflow, Version=9.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35" DisplayName="{SecurityElement.Escape(displayName)}">
              <mxswa:ActivityReference.Properties>
                <sco:Collection x:TypeArguments="Activity" x:Key="Activities" xmlns:sco="clr-namespace:System.Collections.ObjectModel;assembly=mscorlib">
                  <mxswa:ActivityReference AssemblyQualifiedName="{SecurityElement.Escape(assemblyQualifiedName)}" DisplayName="{SecurityElement.Escape(displayName)}">
                    <mxswa:ActivityReference.Arguments />
                  </mxswa:ActivityReference>
                </sco:Collection>
              </mxswa:ActivityReference.Properties>
            </mxswa:ActivityReference>
          </mxswa:Workflow>
        </Activity>
        """;

    [Fact]
    public void Same_type_in_another_assembly_does_not_match()
    {
        var xaml = ProcessXaml("Configure", $"{Type}, Contoso.Steps.Config, Version=1.0.0.0, Culture=neutral, PublicKeyToken=abc123");

        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "Contoso.Steps.Config"));
        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "contoso.steps.config"));
        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "Contoso.Steps.Config2"));
    }

    [Fact]
    public void A_type_name_prefix_does_not_match()
    {
        var xaml = ProcessXaml("Send", "Contoso.Steps.SendEmail, Contoso.Steps, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null");

        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, "Contoso.Steps.Send", "Contoso.Steps"));
        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, "Contoso.Steps.SendEmail", "Contoso.Steps"));
    }

    [Fact]
    public void Type_name_comparison_is_case_sensitive()
    {
        var xaml = ProcessXaml("Configure", $"{Type}, Contoso.Steps.Config");

        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, Type.ToLowerInvariant(), "Contoso.Steps.Config"));
    }

    [Fact]
    public void Mentions_outside_an_activity_reference_do_not_match()
    {
        var xaml = ProcessXaml($"{Type}, Contoso.Steps.Config", "Other.Type, Other.Assembly")
            .Replace("<x:Members>", $"<x:Members><!-- {Type} --><Variable x:Name=\"{Type}\" />", StringComparison.Ordinal);

        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "Contoso.Steps.Config"));
    }

    [Fact]
    public void A_different_version_or_public_key_token_still_matches()
    {
        var xaml = ProcessXaml("Configure", $"{Type}, Contoso.Steps.Config, Version=3.4.5.6, Culture=neutral, PublicKeyToken=ffffffffffffffff");

        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "Contoso.Steps.Config"));
        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, $"{Type}, Contoso.Steps.Config, Version=1.0.0.0", "Contoso.Steps.Config"));
    }

    [Fact]
    public void An_empty_assembly_name_matches_on_type_only()
    {
        var xaml = ProcessXaml("Configure", $"{Type}, Contoso.Steps.Config2, Version=1.0.0.0");

        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, null));
        Assert.True(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "  "));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("<Activity><mxswa:ActivityReference AssemblyQualifiedName=\"Contoso.Steps.Config.ServiceConfiguration, Contoso.Steps.Config\">")]
    [InlineData("Contoso.Steps.Config.ServiceConfiguration, Contoso.Steps.Config")]
    [InlineData("<!DOCTYPE a [<!ENTITY x \"y\">]><a><ActivityReference AssemblyQualifiedName=\"Contoso.Steps.Config.ServiceConfiguration, Contoso.Steps.Config\" /></a>")]
    public void Malformed_null_or_missing_xaml_does_not_match(string? xaml)
    {
        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, Type, "Contoso.Steps.Config"));
    }

    [Fact]
    public void An_empty_type_name_never_matches()
    {
        var xaml = ProcessXaml("Configure", $"{Type}, Contoso.Steps.Config");

        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, " ", "Contoso.Steps.Config"));
        Assert.False(WorkflowActivityMatching.XamlCallsActivity(xaml, null, null));
    }
}
