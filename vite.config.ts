import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const workflowManifestId = "virtual:workflow-folder-manifest";
const resolvedWorkflowManifestId = `\0${workflowManifestId}`;
const workflowLocalEnvId = "virtual:workflow-local-env";
const resolvedWorkflowLocalEnvId = `\0${workflowLocalEnvId}`;

function fromConfigUrl(path: string) {
  return decodeURIComponent(new URL(path, import.meta.url).pathname);
}

function readWorkflowFolders() {
  const workflowsDir = fromConfigUrl("./src/workflows/");
  const legacyWorkflowDir = fromConfigUrl("./src/workflow/");
  const folders = fs.existsSync(workflowsDir)
    ? fs
        .readdirSync(workflowsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];

  if (fs.existsSync(legacyWorkflowDir) && !folders.includes("workflow")) {
    folders.push("workflow");
  }

  return folders.sort((a, b) => a.localeCompare(b));
}

function parseWorkflowEnv(content: string) {
  return Object.fromEntries(
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const equalsIndex = line.indexOf("=");

        if (equalsIndex === -1) {
          return ["", ""];
        }

        const key = line.slice(0, equalsIndex).trim();
        let value = line.slice(equalsIndex + 1).trim();

        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }

        return [key, value];
      })
      .filter(([key]) => key),
  );
}

function readWorkflowLocalEnv() {
  const workflowsDir = fromConfigUrl("./src/workflows/");
  const legacyWorkflowDir = fromConfigUrl("./src/workflow/");

  return Object.fromEntries(
    readWorkflowFolders().map((folder) => {
      const envCandidates =
        folder === "workflow"
          ? [
              path.join(workflowsDir, folder, ".env"),
              path.join(legacyWorkflowDir, ".env"),
            ]
          : [path.join(workflowsDir, folder, ".env")];
      const envPath = envCandidates.find((candidate) => fs.existsSync(candidate));

      if (!envPath) {
        return [folder, {}];
      }

      return [folder, parseWorkflowEnv(fs.readFileSync(envPath, "utf8"))];
    }),
  );
}

function invalidateVirtualModule(server: Parameters<Plugin["configureServer"]>[0], id: string) {
  const module = server.moduleGraph.getModuleById(id);

  if (module) {
    server.moduleGraph.invalidateModule(module);
  }
}

function workflowFolderManifest(): Plugin {
  return {
    name: "workflow-folder-manifest",
    resolveId(id) {
      if (id === workflowManifestId) {
        return resolvedWorkflowManifestId;
      }

      if (id === workflowLocalEnvId) {
        return resolvedWorkflowLocalEnvId;
      }

      return null;
    },
    load(id) {
      if (id === resolvedWorkflowManifestId) {
        return `export const workflowFolderNames = ${JSON.stringify(readWorkflowFolders())};`;
      }

      if (id === resolvedWorkflowLocalEnvId) {
        return `export const workflowLocalEnv = ${JSON.stringify(readWorkflowLocalEnv())};`;
      }

      return null;
    },
    configureServer(server) {
      const workflowsDir = fromConfigUrl("./src/workflows/");
      const legacyWorkflowDir = fromConfigUrl("./src/workflow/");
      server.watcher.add([workflowsDir, legacyWorkflowDir]);
      server.watcher.on("addDir", (path) => {
        if (!path.startsWith(workflowsDir) && path !== legacyWorkflowDir) {
          return;
        }

        invalidateVirtualModule(server, resolvedWorkflowManifestId);
        invalidateVirtualModule(server, resolvedWorkflowLocalEnvId);
        server.ws.send({ type: "full-reload" });
      });
      server.watcher.on("unlinkDir", (path) => {
        if (!path.startsWith(workflowsDir) && path !== legacyWorkflowDir) {
          return;
        }

        invalidateVirtualModule(server, resolvedWorkflowManifestId);
        invalidateVirtualModule(server, resolvedWorkflowLocalEnvId);
        server.ws.send({ type: "full-reload" });
      });
      server.watcher.on("change", (changedPath) => {
        if (!changedPath.endsWith(".env") || !changedPath.startsWith(workflowsDir)) {
          return;
        }

        invalidateVirtualModule(server, resolvedWorkflowLocalEnvId);
        server.ws.send({ type: "full-reload" });
      });
    },
  };
}

export default defineConfig({
  plugins: [workflowFolderManifest(), react()],
});
