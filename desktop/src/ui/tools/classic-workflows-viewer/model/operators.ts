/** Words for the operators the classic designer writes, by their ConditionOperator name. */
const OPERATORS: Record<string, string> = {
  Equal: "equals",
  NotEqual: "does not equal",
  GreaterThan: "is greater than",
  LessThan: "is less than",
  GreaterEqual: "is greater than or equal to",
  LessEqual: "is less than or equal to",
  Like: "matches",
  NotLike: "does not match",
  In: "is one of",
  NotIn: "is not one of",
  Between: "is between",
  NotBetween: "is not between",
  Null: "does not contain data",
  NotNull: "contains data",
  Contains: "contains",
  DoesNotContain: "does not contain",
  BeginsWith: "begins with",
  DoesNotBeginWith: "does not begin with",
  EndsWith: "ends with",
  DoesNotEndWith: "does not end with",
  On: "is on",
  NotOn: "is not on",
  OnOrBefore: "is on or before",
  OnOrAfter: "is on or after",
  Under: "is under",
  NotUnder: "is not under",
  UnderOrEqual: "is under or equal to",
  Above: "is above",
  AboveOrEqual: "is above or equal to",
  EqualUserId: "is the current user",
  NotEqualUserId: "is not the current user",
  EqualBusinessId: "is the current business unit",
  NotEqualBusinessId: "is not the current business unit",
  ContainValues: "contains any of",
  DoesNotContainValues: "contains none of",
};

export interface OperatorText {
  before: string;
  /** What follows the value, such as "days" in "is in the last 7 days". */
  after?: string;
  /** What goes between two values. */
  separator: string;
}

function words(name: string): string {
  return name
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/([0-9])([A-Z])/g, "$1 $2")
    .toLowerCase();
}

export function operatorText(name: string): OperatorText {
  const relative = /^(Last|Next|OlderThan)X(.+)$/.exec(name);
  if (relative) {
    const before = { Last: "is in the last", Next: "is in the next", OlderThan: "is older than" }[relative[1]!]!;
    return { before, after: words(relative[2]!), separator: ", " };
  }

  return {
    before: OPERATORS[name] ?? `is ${words(name)}`,
    separator: name === "Between" || name === "NotBetween" ? " and " : ", ",
  };
}
