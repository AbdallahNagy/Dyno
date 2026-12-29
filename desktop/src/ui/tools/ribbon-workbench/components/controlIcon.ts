import {
  BarChart3,
  CircleCheck,
  CircleSlash,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Flag,
  Folder,
  GitBranch,
  Link,
  List,
  Mail,
  Merge,
  MousePointerClick,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Share2,
  SquareSplitHorizontal,
  Star,
  Trash2,
  Upload,
  UserPlus,
  Workflow,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { BarNode } from "../model/commandBar";
import { attr } from "../model/node";

/** Keywords in a control's id or image, checked in order, and the icon that stands for them. */
const KEYWORDS: [RegExp, LucideIcon][] = [
  [/deactivat|disable/i, CircleSlash],
  [/activat|enable/i, CircleCheck],
  [/delete|remove/i, Trash2],
  [/saveandclose|save/i, Save],
  [/new|add|create/i, Plus],
  [/edit|modify/i, Pencil],
  [/assign/i, UserPlus],
  [/share|sharing/i, Share2],
  [/email|mail|sendshortcut/i, Mail],
  [/refresh/i, RefreshCw],
  [/excel|export/i, FileSpreadsheet],
  [/import|upload/i, Upload],
  [/flow|workflow/i, Workflow],
  [/report|chart/i, BarChart3],
  [/merge/i, Merge],
  [/duplicate|copy|clone/i, Copy],
  [/print/i, Printer],
  [/template|word|document/i, FileText],
  [/follow|favorite/i, Star],
  [/process|stage/i, GitBranch],
  [/connect|link/i, Link],
  [/qualify|flag/i, Flag],
  [/close|cancel/i, X],
  [/open|navigate/i, ExternalLink],
  [/find|search/i, Search],
];

/** The icon to draw for a control: from its modern image or id for built-in ones, a bolt for custom buttons. */
export function controlIcon(node: BarNode): LucideIcon {
  switch (node.type) {
    case "group":
    case "tab":
      return Folder;
    case "menuSection":
      return List;
    case "splitButton":
      return SquareSplitHorizontal;
    default:
      break;
  }
  const image = attr(node.element, "ModernImage") ?? "";
  const key = image && !image.startsWith("$webresource:") ? image : node.id.split(".").pop() ?? "";
  for (const [pattern, icon] of KEYWORDS) if (pattern.test(key)) return icon;
  return node.source === "custom" ? Zap : MousePointerClick;
}
