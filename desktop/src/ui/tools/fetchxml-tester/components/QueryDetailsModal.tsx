import { useEffect, useState, type FormEvent } from "react";
import { Button, Field, Input, Modal, Select, Textarea } from "../../../shared/ui";
import { COLLECTION_NAME_MAX_LENGTH, QUERY_NAME_MAX_LENGTH } from "../model/queryLibrary";
import type { QueryCollection } from "../model/types";

const NEW_COLLECTION = "__new__";
const UNGROUPED = "";

export interface QueryDetailsValue {
  name: string;
  description: string;
  collectionId: string | null;
  /** Set when the user chose "New collection…"; the caller creates it first. */
  newCollectionName?: string;
}

interface QueryDetailsModalProps {
  open: boolean;
  title: string;
  initial: { name: string; description: string; collectionId: string | null };
  collections: QueryCollection[];
  /** Name of the library query the editor holds. Shows "Update" next to "Save as new". */
  updateTarget?: string | null;
  onClose: () => void;
  /** Returns an error to show, or null when it worked. */
  onSubmit: (value: QueryDetailsValue, mode: "new" | "update") => string | null;
}

/** Name, description and collection of a saved query. Used to save and to edit one. */
export function QueryDetailsModal({
  open,
  title,
  initial,
  collections,
  updateTarget = null,
  onClose,
  onSubmit,
}: QueryDetailsModalProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [collection, setCollection] = useState(UNGROUPED);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initial.name);
    setDescription(initial.description);
    setCollection(initial.collectionId ?? UNGROUPED);
    setNewCollectionName("");
    setError(null);
    // Reset only when the dialog opens, not while the user types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = (mode: "new" | "update") => {
    if (!name.trim()) {
      setError("Enter a name for the query.");
      return;
    }
    if (collection === NEW_COLLECTION && !newCollectionName.trim()) {
      setError("Enter a name for the new collection.");
      return;
    }
    const value: QueryDetailsValue = {
      name,
      description,
      collectionId: collection === UNGROUPED || collection === NEW_COLLECTION ? null : collection,
      ...(collection === NEW_COLLECTION ? { newCollectionName } : {}),
    };
    setError(onSubmit(value, mode));
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit(updateTarget ? "update" : "new");
  };

  const sorted = [...collections].sort((left, right) => (
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" })
  ));

  return (
    <Modal open={open} title={title} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
        <Field label="Name" error={error ?? undefined}>
          <Input
            value={name}
            maxLength={QUERY_NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
            placeholder="For example: Active accounts"
            autoFocus
          />
        </Field>
        <Field label="Description">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="min-h-24"
          />
        </Field>
        <Field label="Collection">
          <Select value={collection} onChange={(event) => setCollection(event.target.value)}>
            <option value={UNGROUPED}>Ungrouped</option>
            {sorted.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
            <option value={NEW_COLLECTION}>New collection…</option>
          </Select>
        </Field>
        {collection === NEW_COLLECTION ? (
          <Field label="New collection name">
            <Input
              value={newCollectionName}
              maxLength={COLLECTION_NAME_MAX_LENGTH}
              onChange={(event) => setNewCollectionName(event.target.value)}
              placeholder="For example: Recognition Insight deployment"
            />
          </Field>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {updateTarget ? (
            <>
              <Button type="button" variant="secondary" onClick={() => submit("new")}>
                Save as new
              </Button>
              <Button type="submit">Update</Button>
            </>
          ) : (
            <Button type="submit">Save</Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
