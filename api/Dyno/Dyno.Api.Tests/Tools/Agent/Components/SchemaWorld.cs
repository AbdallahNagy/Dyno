using System.IO.Compression;
using System.Xml.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Dyno.Api.Tests.Tools.Agent.Kernel;
using Dyno.Api.Tools.Agent.Components.Tables;
using Dyno.Api.Tools.Agent.Kernel;
using Xunit;

namespace Dyno.Api.Tests.Tools.Agent.Components;

/// <summary>
/// An in-memory Dataverse schema behind the fake client. Metadata messages read and change it the way Dataverse does,
/// so a plan can be applied and planned again: after an apply the plan must be empty.
/// </summary>
internal sealed class SchemaWorld
{
    public const int English = 1033;
    public const int German = 1031;

    public Dictionary<string, EntityMetadata> Tables { get; } = new(StringComparer.OrdinalIgnoreCase);

    public Dictionary<string, OptionSetMetadata> GlobalChoices { get; } = new(StringComparer.OrdinalIgnoreCase);

    public FakeAgentClient Client { get; }

    /// <summary>The status a key reports when it is read after being created or reactivated.</summary>
    public EntityKeyIndexStatus KeyBuildsTo { get; set; } = EntityKeyIndexStatus.Active;

    public bool FileStorage { get; set; } = true;

    /// <summary>Update a column without its required level, as UpdateAttribute does online.</summary>
    public bool IgnoreRequiredLevel { get; set; }

    /// <summary>Throw from this to make a write fail.</summary>
    public Func<OrganizationRequest, Exception?>? Fail { get; set; }

    public SchemaWorld()
    {
        Client = Data.Client();
        Client.OnExecute = Handle;
    }

    /// <summary>The requests that change metadata, in the order they were sent.</summary>
    public List<OrganizationRequest> Writes =>
        Client.Executed.Where(r => !r.RequestName.StartsWith("Retrieve", StringComparison.Ordinal)).ToList();

    public Capabilities Capabilities() =>
        new("9.2", FileStorage ? new HashSet<string> { TablePlanner.FileStorageTable } : new HashSet<string>(), ExportSolutionAsync: false);

    public PlanContext Context() => new(Client, Capabilities(), "https://world.crm.dynamics.com");

    public ApplyKernel Kernel(TablePlanner? planner = null) => new(
        new ApplyFamily<TableApplySpec>(TablePlanner.Family, planner ?? Planner()),
        Context,
        new KernelOptions(TimeSpan.FromSeconds(5), KernelFakes.NoWaitRetry()));

    public static TablePlanner Planner() => new((_, _) => Task.CompletedTask, TimeSpan.FromSeconds(1));

    public Task<Plan> PlanAsync(TableApplySpec spec, TablePlanner? planner = null) =>
        (planner ?? Planner()).PlanAsync(spec, Context(), CancellationToken.None);

    public async Task<ApplyResult> ApplyAsync(TableApplySpec spec)
    {
        var kernel = Kernel();
        var preview = await kernel.PlanAsync(spec, CancellationToken.None);
        return await kernel.ApplyAsync(spec, preview.Hash, CancellationToken.None);
    }

    // ── Building a starting state ────────────────────────────────────────────

    public EntityMetadata AddTable(string schemaName, string display = "Project", string plural = "Projects", bool user = true, string? primary = null)
    {
        var logical = schemaName.ToLowerInvariant();
        var primaryName = (primary ?? $"{logical.Split('_')[0]}_name").ToLowerInvariant();
        var table = new EntityMetadata
        {
            SchemaName = schemaName,
            LogicalName = logical,
            DisplayName = new Label(display, English),
            DisplayCollectionName = new Label(plural, English),
            Description = new Label("", English),
            OwnershipType = user ? OwnershipTypes.UserOwned : OwnershipTypes.OrganizationOwned,
            IsAuditEnabled = new BooleanManagedProperty(false),
            ChangeTrackingEnabled = false,
            IsCustomizable = new BooleanManagedProperty(true),
            IsRenameable = new BooleanManagedProperty(true),
            CanChangeTrackingBeEnabled = new BooleanManagedProperty(true),
        };
        table.MetadataId = Guid.NewGuid();
        Set(table, "PrimaryIdAttribute", logical + "id");
        Set(table, "PrimaryNameAttribute", primaryName);
        Set(table, "IsManaged", false);
        Set(table, "IsCustomEntity", true);
        Set(table, "HasNotes", false);
        Set(table, "HasActivities", false);
        Set(table, "Attributes", Array.Empty<AttributeMetadata>());
        Set(table, "Keys", Array.Empty<EntityKeyMetadata>());
        Set(table, "ManyToManyRelationships", Array.Empty<ManyToManyRelationshipMetadata>());
        Set(table, "OneToManyRelationships", Array.Empty<OneToManyRelationshipMetadata>());
        Set(table, "ManyToOneRelationships", Array.Empty<OneToManyRelationshipMetadata>());
        Tables[logical] = table;

        var id = new UniqueIdentifierAttributeMetadata { SchemaName = schemaName + "Id", LogicalName = logical + "id", DisplayName = new Label(display, English) };
        Set(id, "IsPrimaryId", true);
        AddColumn(logical, id);
        AddColumn(logical, new StringAttributeMetadata
        {
            SchemaName = primaryName,
            LogicalName = primaryName,
            DisplayName = new Label("Name", English),
            MaxLength = 100,
            FormatName = StringFormatName.Text,
            RequiredLevel = new AttributeRequiredLevelManagedProperty(AttributeRequiredLevel.ApplicationRequired),
        });
        return table;
    }

    /// <summary>A copy that can change without changing the environment.</summary>
    private static AttributeMetadata Copy(AttributeMetadata attribute) =>
        (AttributeMetadata)typeof(object).GetMethod("MemberwiseClone", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(attribute, null)!;

    public T AddColumn<T>(string table, T attribute) where T : AttributeMetadata
    {
        attribute.LogicalName ??= attribute.SchemaName!.ToLowerInvariant();
        attribute.MetadataId ??= Guid.NewGuid();
        attribute.DisplayName ??= new Label(attribute.LogicalName, English);
        attribute.Description ??= new Label("", English);
        attribute.RequiredLevel ??= new AttributeRequiredLevelManagedProperty(AttributeRequiredLevel.None);
        attribute.IsAuditEnabled ??= new BooleanManagedProperty(false);
        attribute.IsCustomizable ??= new BooleanManagedProperty(true);
        attribute.IsRenameable ??= new BooleanManagedProperty(true);
        Set(attribute, "IsManaged", false);
        Set(attribute, "IsCustomAttribute", true);
        var metadata = Tables[table];
        Set(metadata, "Attributes", (metadata.Attributes ?? []).Where(a => a.LogicalName != attribute.LogicalName).Append(attribute).ToArray());
        return attribute;
    }

    /// <summary>statecode and statuscode as a new custom table gets them: Active (0) with Active (1), Inactive (1) with Inactive (2).</summary>
    public StatusAttributeMetadata AddStatus(string table)
    {
        var state = new StateAttributeMetadata { SchemaName = "statecode", OptionSet = new OptionSetMetadata { OptionSetType = OptionSetType.State } };
        state.OptionSet.Options.Add(new StateOptionMetadata { Value = 0, Label = new Label("Active", English) });
        state.OptionSet.Options.Add(new StateOptionMetadata { Value = 1, Label = new Label("Inactive", English) });
        var status = new StatusAttributeMetadata { SchemaName = "statuscode", OptionSet = new OptionSetMetadata { OptionSetType = OptionSetType.Status } };
        status.OptionSet.Options.Add(new StatusOptionMetadata(1, 0) { Label = new Label("Active", English) });
        status.OptionSet.Options.Add(new StatusOptionMetadata(2, 1) { Label = new Label("Inactive", English) });
        AddColumn(table, state);
        AddColumn(table, status);
        Set(Tables[table], "IsStateModelAware", true);
        Set(Tables[table], "EnforceStateTransitions", false);
        return status;
    }

    public StatusOptionMetadata StatusReason(string table, int value) =>
        ((StatusAttributeMetadata)Column(table, "statuscode")).OptionSet.Options.OfType<StatusOptionMetadata>().Single(o => o.Value == value);

    /// <summary>The solution files imported, in order.</summary>
    public List<byte[]> Imports { get; } = [];

    /// <summary>The components added to solutions, in order.</summary>
    public List<AddSolutionComponentRequest> SolutionComponents { get; } = [];

    public AttributeMetadata Column(string table, string column) =>
        Tables[table].Attributes.Single(a => a.LogicalName == column);

    public EntityKeyMetadata AddKey(string table, string schemaName, EntityKeyIndexStatus status, params string[] columns)
    {
        var key = new EntityKeyMetadata { SchemaName = schemaName, KeyAttributes = columns, DisplayName = new Label(schemaName, English) };
        Set(key, "LogicalName", schemaName.ToLowerInvariant());
        Set(key, "EntityKeyIndexStatus", status);
        var metadata = Tables[table];
        Set(metadata, "Keys", (metadata.Keys ?? []).Append(key).ToArray());
        return key;
    }

    public static OptionSetMetadata Options(params (int Value, string Label)[] options)
    {
        var set = new OptionSetMetadata { IsGlobal = false, OptionSetType = OptionSetType.Picklist };
        foreach (var (value, label) in options) set.Options.Add(new OptionMetadata(new Label(label, English), value));
        return set;
    }

    public static void Set(object target, string property, object? value)
    {
        var info = target.GetType().GetProperty(property);
        var setter = info?.GetSetMethod(nonPublic: true);
        Assert.NotNull(setter);
        setter.Invoke(target, [value]);
    }

    // ── Dataverse ────────────────────────────────────────────────────────────

    private OrganizationResponse Handle(OrganizationRequest request)
    {
        if (!request.RequestName.StartsWith("Retrieve", StringComparison.Ordinal) && Fail?.Invoke(request) is { } error) throw error;
        switch (request)
        {
            case RetrieveVersionRequest:
                return new RetrieveVersionResponse { Results = new ParameterCollection { ["Version"] = "9.2.25010.100" } };
            case RetrieveEntityRequest retrieve:
                return Tables.TryGetValue(retrieve.LogicalName, out var found)
                    ? new RetrieveEntityResponse { Results = new ParameterCollection { ["EntityMetadata"] = found } }
                    : throw NotFound($"Could not find entity {retrieve.LogicalName}");
            case RetrieveAttributeRequest attribute:
                return new RetrieveAttributeResponse
                {
                    Results = new ParameterCollection { ["AttributeMetadata"] = IgnoreRequiredLevel ? Copy(Column(attribute.EntityLogicalName, attribute.LogicalName)) : Column(attribute.EntityLogicalName, attribute.LogicalName) },
                };
            case RetrieveOptionSetRequest choice:
                return GlobalChoices.TryGetValue(choice.Name, out var set)
                    ? new RetrieveOptionSetResponse { Results = new ParameterCollection { ["OptionSetMetadata"] = set } }
                    : throw NotFound($"Could not find optionset {choice.Name}");
            case RetrieveEntityKeyRequest key:
                var stored = Tables[key.EntityLogicalName].Keys.Single(k => k.LogicalName == key.LogicalName);
                Set(stored, "EntityKeyIndexStatus", KeyBuildsTo);
                return new RetrieveEntityKeyResponse { Results = new ParameterCollection { ["EntityKeyMetadata"] = stored } };
            case CreateEntityRequest create:
                CreateTable(create);
                break;
            case UpdateEntityRequest update:
                UpdateTable(update);
                break;
            case CreateAttributeRequest create:
                AddColumn(create.EntityName, create.Attribute);
                break;
            case UpdateAttributeRequest update:
                var sent = IgnoreRequiredLevel ? Copy(update.Attribute) : update.Attribute;
                if (IgnoreRequiredLevel) sent.RequiredLevel = Column(update.EntityName, sent.LogicalName).RequiredLevel;
                AddColumn(update.EntityName, sent);
                break;
            case InsertOptionValueRequest insert:
                OptionsOf(insert.EntityLogicalName, insert.AttributeLogicalName).Options.Add(new OptionMetadata(insert.Label, insert.Value));
                break;
            case UpdateOptionValueRequest update:
                UpdateOption(update);
                break;
            case InsertStatusValueRequest insert:
                OptionsOf(insert.EntityLogicalName, insert.AttributeLogicalName).Options.Add(new StatusOptionMetadata(insert.Value!.Value, insert.StateCode) { Label = insert.Label });
                break;
            case AddSolutionComponentRequest component:
                SolutionComponents.Add(component);
                break;
            case ExportSolutionRequest export:
                return new ExportSolutionResponse { Results = new ParameterCollection { ["ExportSolutionFile"] = Export(export.SolutionName) } };
            case ExecuteAsyncRequest { Request: ImportSolutionRequest import }:
                return Import(import);
            case CreateOneToManyRequest lookup:
                AddLookup(lookup.Lookup, [lookup.OneToManyRelationship]);
                break;
            case CreateCustomerRelationshipsRequest customer:
                Set(customer.Lookup, "AttributeType", AttributeTypeCode.Customer);
                AddLookup(customer.Lookup, customer.OneToManyRelationships);
                break;
            case { RequestName: "CreatePolymorphicLookupAttribute" }:
                AddLookup((LookupAttributeMetadata)request.Parameters["Lookup"], (OneToManyRelationshipMetadata[])request.Parameters["OneToManyRelationships"]);
                break;
            case RetrieveRelationshipRequest retrieve:
                return new RetrieveRelationshipResponse { Results = new ParameterCollection { ["RelationshipMetadata"] = FindRelationship(retrieve.Name) } };
            case UpdateRelationshipRequest update:
                FindRelationship(update.Relationship.SchemaName).CascadeConfiguration = ((OneToManyRelationshipMetadata)update.Relationship).CascadeConfiguration;
                break;
            case CreateManyToManyRequest relationship:
                var metadata = relationship.ManyToManyRelationship;
                foreach (var name in new[] { metadata.Entity1LogicalName, metadata.Entity2LogicalName }.Distinct())
                    Set(Tables[name], "ManyToManyRelationships", Tables[name].ManyToManyRelationships.Append(metadata).ToArray());
                break;
            case CreateEntityKeyRequest key:
                AddKey(key.EntityName, key.EntityKey.SchemaName, EntityKeyIndexStatus.Pending, key.EntityKey.KeyAttributes);
                break;
            case ReactivateEntityKeyRequest reactivate:
                Set(Tables[reactivate.EntityLogicalName].Keys.Single(k => k.LogicalName == reactivate.EntityKeyLogicalName),
                    "EntityKeyIndexStatus", EntityKeyIndexStatus.Pending);
                break;
        }

        return new OrganizationResponse();
    }

    /// <summary>
    /// A lookup column and its relationships, as Dataverse keeps them: the column (new, or an existing one that gets a
    /// table more) lists every table it points to, and each relationship sits on the referencing table.
    /// </summary>
    private void AddLookup(LookupAttributeMetadata lookup, IEnumerable<OneToManyRelationshipMetadata> relationships)
    {
        foreach (var relationship in relationships)
        {
            var table = relationship.ReferencingEntity;
            var logical = (lookup.LogicalName ?? lookup.SchemaName!).ToLowerInvariant();
            var column = Tables[table].Attributes.OfType<LookupAttributeMetadata>().FirstOrDefault(a => a.LogicalName == logical) ?? AddColumn(table, lookup);
            column.Targets = [.. (column.Targets ?? []).Append(relationship.ReferencedEntity).Distinct()];
            relationship.ReferencingAttribute = logical;
            relationship.IsCustomizable ??= new BooleanManagedProperty(true);
            Set(Tables[table], "ManyToOneRelationships", Tables[table].ManyToOneRelationships.Append(relationship).ToArray());
        }
    }

    public OneToManyRelationshipMetadata FindRelationship(string name) =>
        Tables.Values.SelectMany(t => t.ManyToOneRelationships ?? []).First(r => string.Equals(r.SchemaName, name, StringComparison.OrdinalIgnoreCase));

    private void CreateTable(CreateEntityRequest create)
    {
        var entity = create.Entity;
        var primary = (StringAttributeMetadata)create.PrimaryAttribute;
        var table = AddTable(
            entity.SchemaName,
            Labels.Text(entity.DisplayName, English) ?? "",
            Labels.Text(entity.DisplayCollectionName, English) ?? "",
            entity.OwnershipType == OwnershipTypes.UserOwned,
            primary.SchemaName);
        if (entity.Description is not null) table.Description = entity.Description;
        if (entity.IsAuditEnabled is not null) table.IsAuditEnabled = entity.IsAuditEnabled;
        if (entity.ChangeTrackingEnabled is not null) table.ChangeTrackingEnabled = entity.ChangeTrackingEnabled;
        Settings(table, entity);
        Set(table, "HasNotes", create.HasNotes);
        Set(table, "HasActivities", create.HasActivities);
        AddStatus(table.LogicalName);
        var name = (StringAttributeMetadata)Column(table.LogicalName, primary.SchemaName.ToLowerInvariant());
        name.MaxLength = primary.MaxLength;
        name.DisplayName = primary.DisplayName;
    }

    /// <summary>The table settings an entity in a create or update request sets; the rest stay.</summary>
    private static void Settings(EntityMetadata table, EntityMetadata entity)
    {
        if (entity.AutoCreateAccessTeams is not null) table.AutoCreateAccessTeams = entity.AutoCreateAccessTeams;
        if (entity.IsQuickCreateEnabled is not null) table.IsQuickCreateEnabled = entity.IsQuickCreateEnabled;
        if (entity.IsDuplicateDetectionEnabled is not null) table.IsDuplicateDetectionEnabled = entity.IsDuplicateDetectionEnabled;
        if (entity.IsMailMergeEnabled is not null) table.IsMailMergeEnabled = entity.IsMailMergeEnabled;
        if (entity.IsConnectionsEnabled is not null) table.IsConnectionsEnabled = entity.IsConnectionsEnabled;
        if (entity.IsValidForQueue is not null) table.IsValidForQueue = entity.IsValidForQueue;
    }

    private void UpdateTable(UpdateEntityRequest update)
    {
        var table = Tables[update.Entity.LogicalName];
        var entity = update.Entity;
        if (entity.DisplayName is not null) table.DisplayName = entity.DisplayName;
        if (entity.DisplayCollectionName is not null) table.DisplayCollectionName = entity.DisplayCollectionName;
        if (entity.Description is not null) table.Description = entity.Description;
        if (entity.IsAuditEnabled is not null) table.IsAuditEnabled = entity.IsAuditEnabled;
        if (entity.ChangeTrackingEnabled is not null) table.ChangeTrackingEnabled = entity.ChangeTrackingEnabled;
        if (entity.IsBusinessProcessEnabled is not null) table.IsBusinessProcessEnabled = entity.IsBusinessProcessEnabled;
        Settings(table, entity);
        if (update.Parameters.Contains("HasNotes")) Set(table, "HasNotes", update.HasNotes);
        if (update.Parameters.Contains("HasActivities")) Set(table, "HasActivities", update.HasActivities);
    }

    // ── Solution export and import, for status reason transitions ──────────

    /// <summary>An unmanaged export of a solution's tables, holding each one's statuscode column as Dataverse writes it.</summary>
    private byte[] Export(string solution)
    {
        var entities = new XElement("Entities");
        foreach (var component in SolutionComponents.Where(c => c.SolutionUniqueName == solution && c.ComponentType == 1))
        {
            var table = Tables.Values.Single(t => t.MetadataId == component.ComponentId);
            var status = (StatusAttributeMetadata)Column(table.LogicalName, "statuscode");
            var options = new XElement("options", status.OptionSet.Options.OfType<StatusOptionMetadata>().Select(o =>
            {
                var element = new XElement("status", new XAttribute("value", o.Value!.Value), new XAttribute("state", o.State!.Value));
                if (o.TransitionData is not null) element.Add(new XAttribute("TransitionData", o.TransitionData));
                element.Add(new XElement("labels", new XElement("label", new XAttribute("description", o.Label.LocalizedLabels[0].Label), new XAttribute("languagecode", English))));
                return element;
            }));
            entities.Add(new XElement("Entity",
                new XElement("Name", table.LogicalName),
                new XElement("EntityInfo", new XElement("entity", new XAttribute("Name", table.LogicalName),
                    new XElement("attributes", new XElement("attribute", new XAttribute("PhysicalName", "statuscode"),
                        new XElement("Type", "status"),
                        new XElement("LogicalName", "statuscode"),
                        new XElement("optionset", new XElement("OptionSetType", "status"), options))),
                    new XElement("EnforceStateTransitions", table.EnforceStateTransitions == true ? "1" : "0")))));
        }

        using var output = new MemoryStream();
        using (var zip = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true))
        {
            Write(zip, "solution.xml", new XElement("ImportExportXml", new XElement("SolutionManifest", new XElement("UniqueName", solution), new XElement("Version", "1.0.0.0"), new XElement("Managed", "0"))));
            Write(zip, "customizations.xml", new XElement("ImportExportXml", entities));
        }

        return output.ToArray();
    }

    private static void Write(ZipArchive zip, string name, XElement content)
    {
        using var stream = zip.CreateEntry(name).Open();
        new XDocument(content).Save(stream);
    }

    /// <summary>Imports the transitions and the enforcement flag of each table in the file, as an import job that succeeds.</summary>
    private OrganizationResponse Import(ImportSolutionRequest import)
    {
        Imports.Add(import.CustomizationFile);
        using var zip = new ZipArchive(new MemoryStream(import.CustomizationFile), ZipArchiveMode.Read);
        using var stream = zip.GetEntry("customizations.xml")!.Open();
        foreach (var entity in XDocument.Load(stream).Descendants("entity"))
        {
            var table = Tables[(string)entity.Attribute("Name")!];
            foreach (var status in entity.Descendants("status"))
                StatusReason(table.LogicalName, (int)status.Attribute("value")!).TransitionData = (string?)status.Attribute("TransitionData");
            Set(table, "EnforceStateTransitions", entity.Element("EnforceStateTransitions")!.Value == "1");
        }

        var operation = Guid.NewGuid();
        Client.Records[("asyncoperation", operation)] = new Entity("asyncoperation", operation)
        {
            ["statecode"] = new OptionSetValue(3),
            ["statuscode"] = new OptionSetValue(30),
        };
        return new ExecuteAsyncResponse { Results = new ParameterCollection { ["AsyncJobId"] = operation } };
    }

    private OptionSetMetadata OptionsOf(string table, string column) =>
        ((EnumAttributeMetadata)Column(table, column)).OptionSet;

    private void UpdateOption(UpdateOptionValueRequest update)
    {
        var attribute = Column(update.EntityLogicalName, update.AttributeLogicalName);
        var option = attribute is BooleanAttributeMetadata boolean
            ? (update.Value == 1 ? boolean.OptionSet.TrueOption : boolean.OptionSet.FalseOption)
            : OptionsOf(update.EntityLogicalName, update.AttributeLogicalName).Options.Single(o => o.Value == update.Value);
        // MergeLabels: the given language changes, other languages stay.
        foreach (var label in update.Label.LocalizedLabels)
        {
            var existing = option.Label.LocalizedLabels.FirstOrDefault(l => l.LanguageCode == label.LanguageCode);
            if (existing is not null) existing.Label = label.Label;
            else option.Label.LocalizedLabels.Add(label);
        }
    }

    private static Exception NotFound(string message) => FakeAgentClient.Fault(unchecked((int)0x80040217), message);
}
