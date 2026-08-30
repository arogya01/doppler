import { useEffect, useRef, useState } from "react";
import type { BranchId } from "../../semantic-engine";

export function useWorkbenchOverlays({
  branchId,
  defaultTargetBranchId,
}: {
  readonly branchId: BranchId;
  readonly defaultTargetBranchId: BranchId | null;
}) {
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [branchFromOpen, setBranchFromOpen] = useState(false);
  const [branchFromName, setBranchFromName] = useState("");
  const [mergeTargetId, setMergeTargetId] = useState<BranchId>(
    defaultTargetBranchId ?? branchId,
  );
  const mergeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (branchMenuOpen) {
        setBranchMenuOpen(false);
        event.preventDefault();
        return;
      }
      if (mergeOpen) {
        setMergeOpen(false);
        mergeButtonRef.current?.focus();
        event.preventDefault();
        return;
      }
      if (compareOpen) {
        setCompareOpen(false);
        event.preventDefault();
        return;
      }
      if (branchFromOpen) {
        setBranchFromOpen(false);
        event.preventDefault();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [branchMenuOpen, branchFromOpen, compareOpen, mergeOpen]);

  return {
    branchMenuOpen,
    mergeOpen,
    compareOpen,
    branchFromOpen,
    branchFromName,
    mergeTargetId,
    mergeButtonRef,
    setBranchMenuOpen,
    setMergeOpen,
    setCompareOpen,
    setBranchFromOpen,
    setBranchFromName,
    setMergeTargetId,
  };
}
