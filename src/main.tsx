import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { createBrowserRuntime } from "./app/runtime";
import { commerceProjectDocument } from "./fixtures/commerce-project";
import { commerceConsumerInventory } from "./fixtures/commerce-consumers";
import { IndexedDbProjectRepository } from "./persistence/indexeddb";
import { createProjectWorkspace } from "./project-workspace/workspace";
import { objectId } from "./semantic-engine/ids";
import "./app/styles.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Application root element was not found");
}

const nextUuid = () => globalThis.crypto.randomUUID();
const repository = new IndexedDbProjectRepository("doppler-v1");
const workspace = createProjectWorkspace({
  repository,
  demoProject: commerceProjectDocument,
  consumerInventory: commerceConsumerInventory,
  nextObjectId: () => objectId(`object_${nextUuid()}`),
});
const runtime = createBrowserRuntime(nextUuid);

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App workspace={workspace} runtime={runtime} />
    </ErrorBoundary>
  </StrictMode>,
);
