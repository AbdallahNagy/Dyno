---
name: dyno-plugins
description: Register Dataverse plug-in assemblies and packages, plug-in steps with images, and Custom APIs with Dyno, and debug plug-in failures from trace logs. Use when deploying a plug-in .dll or .nupkg, adding or changing a step, creating a Custom API, or investigating a plug-in error.
---

# Plug-ins and Custom APIs with Dyno

## Order

Build the project yourself (a classic assembly must be strong-name signed), then `plugin_deploy`, then `plugin_step_apply`, then `customapi_apply`.

## Deploy

- Give `plugin_deploy` the absolute path of the built .dll, or of the .nupkg for a plug-in package (online only).
- An unchanged file plans nothing, so deploying after every build is safe.
- A plug-in type missing from the new file blocks the update. Its steps must be removed first (`remove` kind pluginstep, which always asks): tell the user before doing it.

## Steps

Name each step `<PluginType>: <Message> of <table>`, for example `Contoso.Plugins.SetCode: Create of con_project`. Send all steps of a feature in one `plugin_step_apply` call.

| The plug-in... | stage | mode |
| --- | --- | --- |
| validates and may cancel the operation | preValidation, or preOperation inside the transaction | sync |
| sets values on the record being saved | preOperation (no extra update needed) | sync |
| works on other records or calls out, and the user need not wait | postOperation | async, with `asyncAutoDelete` |
| must finish before the save returns | postOperation | sync |

- An Update step always has `filteringAttributes`: the columns whose change matters. Never leave Update unfiltered.
- Images hold only the columns the code reads. Pre images for Update and Delete; post images only in postOperation.

## Custom APIs

- Custom APIs are online only. On-premises, define the message as a custom process action with `process_apply` kind action.
- `uniqueName` is the prefix plus a PascalCase verb: `con_CloseProject`. Deploy the plug-in first and set `pluginType`.
- `binding` entity when the API acts on one record. `isFunction` only for reads without side effects.
- `binding`, `isFunction`, `stepType`, `workflowEnabled` and a parameter's type are fixed once saved; changing one recreates the API, which always asks. Decide them before the first apply.

## When a plug-in fails

1. `inspect_solution` kind plugintrace with a `filter` on the type or a `table`, and a small `top`. Read the newest exception before changing code.
2. `inspect_solution` kind pluginstep for the step's registration.
3. An empty trace list usually means plug-in trace logging is off in the environment: tell the user.
