---
name: dyno-alm
description: Manage Dataverse solutions with Dyno — publishers, unmanaged solutions, patches, environment variables, connection references, export, import and layers. Use when setting up a solution, moving changes between environments, creating or rolling up a patch, or finding out why a customization does not show.
---

# Solutions and deployment with Dyno

## Set up

- `solution_apply` with `publisher` and `solution`. Ask the user for the prefix and `optionValuePrefix` once: both are permanent. Start the solution at version 1.0.0.0.
- One unmanaged solution per deployable unit. Nothing goes into the Default solution.
- Add existing components with `components`. Set `addRequired` only when the user wants dependencies too: it can pull in many components.

## Settings that differ per environment

- URLs, ids and switches become environment variables (`config_apply`, `schemaName` like `con_ApiUrl`). Set `defaultValue` in development; give each target its value at import.
- Every connector a flow uses needs a connection reference.
- Secrets are not set through Dyno: they need Azure Key Vault and the maker portal.

## Move changes to another environment

1. Raise the solution `version` with `solution_apply`: importing the version already installed changes nothing.
2. `solution_export` with `managed` true for test and production, false for source control and other development environments. It answers the file path.
3. `solution_import` on the target connection with that path. It always asks. Pass `environmentVariables` and `connectionReferences` for the target.
   - mode update for a normal deployment.
   - mode upgrade (managed) when removed components must also be deleted in the target.
   - mode stage (managed) to import a holding solution only.
   - `overwriteUnmanagedCustomizations` only when the user asks for it.

## Patches

- `patch` `version` keeps the solution's major and minor: 1.0.1.0 for solution 1.0.0.0.
- Put changes into the patch by giving its unique name as `solution` on the apply tools. Read the name from the result or from `inspect_solution` kind solution.
- `rollUp` merges the patches into the solution with a new version and deletes them. It always asks.

## A change does not show

`inspect_solution` kind layers with `componentKind` and `name`. A managed layer above the unmanaged one wins. `remove` kind activelayer takes the unmanaged layer away (always asks) so the managed one shows again.
