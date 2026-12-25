import { useEffect, useState } from "react";
import { Button, Field, Input, Modal, Select, Textarea } from "../../../shared/ui";
import type { QueryCollection } from "../model/types";

export interface SaveQueryValues {
  name: string;
  description: string;
  collectionId: string | null;
}

interface SaveQueryModalProps {
  open: boolean;
  collections: QueryCollection[];
  onClose: () => void;
  onSave: (values: SaveQueryValues) => void;
}

export function SaveQueryModal({ open, collections, onClose, onSave }: SaveQueryModalProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [collectionId, setCollectionId] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDescription("");
    setCollectionId("");
    setNameError(null);
  }, [open]);

  const handleSave = () => {
    if (!name.trim()) {
      setNameError("Enter a name for this query.");
      return;
    }
    onSave({
      name: name.trim(),
      description,
      collectionId: collectionId || null,
    });
  };

  return (
    <Modal open={open} title="Save query" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Name" error={nameError}>
          <Input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (nameError) setNameError(null);
            }}
            maxLength={80}
            autoFocus
          />
        </Field>
        <Field label="Description">
          <Textarea
            aria-label="Query description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="min-h-24 bg-surface p-3 text-fg-strong"
          />
        </Field>
        <Field label="Collection">
          <Select
            value={collectionId}
            onChange={(event) => setCollectionId(event.target.value)}
          >
            <option value="">Ungrouped</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={handleSave}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
