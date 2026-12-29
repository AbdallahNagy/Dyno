using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Text.RegularExpressions;
using Dyno.Api.Tools.Agent.Components.Processes;

namespace Dyno.Api.Tools.ClassicWorkflows;

/// <summary>
/// The Visual Basic expressions a classic definition holds, taken apart as text. Nothing is compiled or run. Only the
/// forms the designer writes are understood; everything else is left to the caller as unknown.
/// </summary>
internal static partial class ClassicExpression
{
    [GeneratedRegex(@"^[\p{L}_][\p{L}\p{N}_]*$")]
    private static partial Regex IdentifierPattern();

    public static bool IsIdentifier(string text) => IdentifierPattern().IsMatch(text);

    /// <summary>The expression inside <c>[...]</c>, or null when the text is a plain literal.</summary>
    public static string? Inside(string? text)
    {
        var trimmed = text?.Trim();
        return trimmed is { Length: >= 2 } && trimmed[0] == '[' && trimmed[^1] == ']' ? trimmed[1..^1].Trim() : null;
    }

    /// <summary>The items of <c>New Object() { a, "b", c }</c>, or null when the text has another form.</summary>
    public static List<string>? Items(string? expression)
    {
        var text = Inside(expression) ?? expression?.Trim() ?? "";
        var open = text.IndexOf('{');
        return open >= 0 && text[^1] == '}' && text[..open].Replace(" ", "").Equals("NewObject()", StringComparison.OrdinalIgnoreCase)
            ? Split(text[(open + 1)..^1])
            : null;
    }

    /// <summary>Splits at commas that are outside quotes, parentheses and braces.</summary>
    public static List<string> Split(string text)
    {
        var parts = new List<string>();
        var start = 0;
        var depth = 0;
        var quoted = false;
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c == '"') quoted = !quoted;
            if (quoted) continue;
            if (c is '(' or '{') depth++;
            if (c is ')' or '}') depth--;
            if (c != ',' || depth != 0) continue;
            parts.Add(text[start..i].Trim());
            start = i + 1;
        }

        var last = text[start..].Trim();
        if (last.Length > 0 || parts.Count > 0) parts.Add(last);
        return parts;
    }

    /// <summary>Whether the whole text is one quoted string, and its value.</summary>
    public static bool TryString(string text, [NotNullWhen(true)] out string? value)
    {
        value = null;
        if (text.Length < 2 || text[0] != '"' || text[^1] != '"') return false;
        for (var i = 1; i < text.Length - 1; i++)
        {
            if (text[i] != '"') continue;
            if (i + 1 >= text.Length - 1 || text[i + 1] != '"') return false;
            i++;
        }

        value = VbText.Unquote(text);
        return true;
    }

    /// <summary>Whether the whole text is one call, <c>Name(arguments)</c> followed only by member access or nothing.</summary>
    public static bool TryCall(string text, [NotNullWhen(true)] out string? name, out string arguments, out string rest)
    {
        name = null;
        arguments = rest = "";
        var open = text.IndexOf('(');
        if (open < 0 || !text[..open].Split('.').All(part => IsIdentifier(part.Trim()))) return false;
        var depth = 0;
        var quoted = false;
        for (var i = open; i < text.Length; i++)
        {
            var c = text[i];
            if (c == '"') quoted = !quoted;
            if (quoted) continue;
            if (c == '(') depth++;
            if (c != ')' || --depth != 0) continue;
            name = text[..open].Trim();
            arguments = text[(open + 1)..i].Trim();
            rest = text[(i + 1)..].Trim();
            return true;
        }

        return false;
    }

    /// <summary>The key of <c>InputEntities("key")</c> or <c>CreatedEntities("key").Id</c>.</summary>
    public static bool TryEntityKey(string? expression, [NotNullWhen(true)] out string? key)
    {
        key = null;
        var text = Inside(expression) ?? expression?.Trim();
        if (text is null || !TryCall(text, out var name, out var arguments, out var rest)) return false;
        if (name is not ("InputEntities" or "CreatedEntities" or "UpdatedEntities") || rest is not ("" or ".Id")) return false;
        return TryString(arguments, out key);
    }

    public static bool TryNumber(string text, out bool whole)
    {
        whole = long.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out _);
        return whole || decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out _);
    }
}
