---
seoTitle: "Copy Dataverse Many-to-Many Links | Dyno"
seoDescription: "Copy Dataverse many-to-many associations, such as user roles or custom N:N links, from one environment to several others, with filters, a preview, and results."
features:
  - Choose a source and one or more target environments
  - Pick a many-to-many relationship, including custom N:N tables
  - Filter either side of the relationship with FetchXML
  - Preview matching pairs and each target's plan before anything is written
  - Associate missing links, and optionally disassociate extra target links after confirming
  - Follow each target's job with associated, skipped, and failed counts
---

## Copy associations between environments

Many-to-Many Migration copies N:N links from one Dataverse or Dynamics 365 environment to others. Typical links are security role assignments (`systemuserroles`), team membership, or a custom intersect table. It never creates or updates records: both records must already exist in the target with the same IDs. Run Data Migration first when the records themselves are missing.

Choose a source and one or more targets, then pick a relationship. The list shows the schema name, both tables, the intersect table, and whether the relationship is custom or self-referential.

## Filter, preview, associate, and disassociate

Narrow either side of the relationship with a FetchXML filter. An empty filter includes every association. Open **Preview** to see the matching pairs by display name and the total count. When a target is selected, the preview also shows how many links will be associated, are already linked, or cannot be written because a record is missing in the target.

**Associate** is on by default and creates links that the target does not already have. **Disassociate** is off by default. Turning it on explains that target links within the filters that are not in the source will be removed, and with no filters that means every link of the relationship. Before the run starts you confirm the count for each target. If more links would be removed when the run starts, nothing is removed.

Each target runs as its own job. A failed start or a failed job on one target does not stop the others.

## Promote through your environments

Add several targets in the order you promote. Many-to-Many Migration starts every pending target, then shows associated, already linked, not found, disassociated, and failed counts for each one. Retry a failed or partial target without starting the others again.

## When to use it

- Copy user role assignments to a new environment.
- Keep custom N:N configuration links in step across environments.
- Re-link records after a data migration, once both sides exist in the target with the same IDs.

Records must already exist in the target with the same IDs. Associations move directly between your machine and your environments. Nothing passes through a third-party service.
