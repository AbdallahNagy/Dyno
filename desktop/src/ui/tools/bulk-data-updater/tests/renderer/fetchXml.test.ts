import { describe, expect, it } from "vitest";
import { lookupSearchXml, prepareFetchXml, rootEntityName } from "../../model/fetchXml";

const primaryIds: Record<string, string> = { account: "accountid", contact: "contactid" };
const primaryIdOf = (entity: string) => primaryIds[entity];

function parse(xml: string): Document {
  return new DOMParser().parseFromString(xml, "application/xml");
}

describe("prepareFetchXml", () => {
  it("adds the primary id, aliases link-entities with columns, and lists the columns by result key", () => {
    const result = prepareFetchXml(
      '<fetch page="3" count="10"><entity name="account"><attribute name="name" /><attribute name="revenue" alias="rev" /><link-entity name="contact" from="contactid" to="primarycontactid"><attribute name="fullname" /></link-entity><link-entity name="contact" from="parentcustomerid" to="accountid" alias="kids"><attribute name="emailaddress1" /></link-entity></entity></fetch>',
      primaryIdOf,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entity).toBe("account");
    expect(result.value.columns.map((c) => c.key)).toEqual(["name", "rev", "contact1.fullname", "kids.emailaddress1"]);
    const doc = parse(result.value.previewXml);
    expect(doc.documentElement.hasAttribute("page")).toBe(false);
    expect(doc.documentElement.hasAttribute("count")).toBe(false);
    const root = doc.documentElement.firstElementChild!;
    expect(root.firstElementChild?.getAttribute("name")).toBe("accountid");
    expect(doc.getElementsByTagName("link-entity")[0]!.getAttribute("alias")).toBe("contact1");
  });

  it("does not add the primary id to an all-attributes query and keeps top", () => {
    const result = prepareFetchXml('<fetch top="20"><entity name="account"><all-attributes /></entity></fetch>', primaryIdOf);

    expect(result.ok && result.value.allAttributes).toBe(true);
    expect(result.ok && result.value.top).toBe(20);
    expect(result.ok && result.value.previewXml).not.toContain('name="accountid"');
  });

  it.each([
    ["", "Enter a FetchXML query."],
    ["<fetch><entity name='account'>", "The FetchXML is not well formed."],
    ["<fetch aggregate='true'><entity name='account'><attribute name='accountid' aggregate='count' alias='n'/></entity></fetch>", "Aggregate queries return no record IDs. Remove aggregate and groupby."],
    ["<fetch><entity name='lead'/></fetch>", "There is no table named lead in this environment."],
    ["<query/>", "The root element must be <fetch>."],
  ])("rejects %s", (xml, error) => {
    expect(prepareFetchXml(xml, primaryIdOf)).toEqual({ ok: false, error });
  });

  it("reads the root table from text being typed", () => {
    expect(rootEntityName("<fetch><entity name='Contact'><attribute name='fullname'/></entity></fetch>")).toBe("contact");
    expect(rootEntityName("<fetch><entity")).toBeNull();
  });

  it("escapes the lookup search text", () => {
    const xml = lookupSearchXml("contact", "contactid", "fullname", 'A&B "x"');
    const condition = parse(xml).getElementsByTagName("condition")[0]!;
    expect(condition.getAttribute("value")).toBe('%A&B "x"%');
  });
});
