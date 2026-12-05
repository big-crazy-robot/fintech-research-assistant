// Browser logic for the single page: process documents, poll the status, ask, render the answer.
// Text from the backend is always inserted with textContent, never as HTML.

interface DocumentInfo {
  doc_id: string;
  label: string;
  url: string;
}

interface IngestStatus {
  state: "idle" | "running" | "done" | "failed";
  stage: string;
  progress: string;
  error: string | null;
  documents: number;
  chunks: number;
  entities: number;
  relations: number;
  rejected_relations: number;
  failed_batches: number;
  warnings: string[];
}

interface Source {
  n: number;
  kind: "graph" | "text";
  label: string;
  text: string;
  fact: string | null;
  cited: boolean;
}

interface QueryResponse {
  answer: string;
  mode: "hybrid" | "vector_only";
  entities: { id: string; name: string; type: string }[];
  relations: string[];
  sources: Source[];
  warnings: string[];
}

interface Entity {
  id: string;
  name: string;
  type: string;
  mentions: string[];
}

interface EntityDetail {
  entity: Entity;
  facts: { statement: string; evidence: { quote: string }[] }[];
}

const POLL_MS = 1500;

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

function element(tag: string, className = "", text = ""): HTMLElement {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text) created.textContent = text;
  return created;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    // A validation error (422) carries a list of problems; anything else a sentence.
    const detail = Array.isArray(body?.detail)
      ? body.detail.map((problem: { msg: string }) => problem.msg).join("; ")
      : body?.detail;
    throw new Error(detail ?? `The server answered ${response.status}`);
  }
  return response.json() as Promise<T>;
}

function showNotes(list: HTMLElement, notes: string[], className = "") {
  list.replaceChildren(...notes.map((note) => element("li", className, note)));
}

// --- 1. Documents and processing ---

const ingestButton = byId<HTMLButtonElement>("ingest");
const askButton = byId<HTMLButtonElement>("ask-button");
const statusLine = byId("status");
const statusNotes = byId("status-notes");

async function loadDocuments() {
  const documents = await api<DocumentInfo[]>("/documents");
  byId("documents").replaceChildren(
    ...documents.map((item) => {
      const link = element("a", "", item.label) as HTMLAnchorElement;
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      const row = element("li");
      row.append(link);
      return row;
    }),
  );
}

function showStatus(status: IngestStatus) {
  const running = status.state === "running";
  ingestButton.disabled = running;
  ingestButton.textContent = status.state === "done" ? "Process again" : "Process documents";
  askButton.disabled = status.state !== "done";
  statusLine.dataset.state = status.state;

  if (status.state === "idle") {
    statusLine.textContent = "Not processed yet.";
  } else if (running) {
    statusLine.textContent = `${status.stage}… ${status.progress}`;
  } else if (status.state === "failed") {
    statusLine.textContent = `Failed: ${status.error}`;
  } else {
    statusLine.textContent =
      `Ready: ${status.documents} reports, ${status.chunks} passages, ` +
      `${status.entities} entities, ${status.relations} relations.`;
  }

  const notes = [...status.warnings];
  if (status.state === "done" && status.rejected_relations > 0) {
    notes.push(
      `${status.rejected_relations} extracted relations were dropped: the quote given as evidence, ` +
        "or one of the names, was not in the text.",
    );
  }
  showNotes(statusNotes, notes);
}

// Keeps asking while a run is in progress, and also after a failed request: a restart of the
// backend or one lost answer must not leave the page frozen on "running".
async function refreshStatus() {
  try {
    const status = await api<IngestStatus>("/ingest/status");
    showStatus(status);
    if (status.state === "running") {
      window.setTimeout(refreshStatus, POLL_MS);
    } else if (status.state === "done") {
      await loadEntities();
    }
  } catch (error) {
    statusLine.textContent = `Backend not reachable, trying again: ${(error as Error).message}`;
    window.setTimeout(refreshStatus, POLL_MS * 3);
  }
}

ingestButton.addEventListener("click", async () => {
  try {
    showStatus(await api<IngestStatus>("/ingest", { method: "POST" }));
  } catch (error) {
    statusLine.textContent = `Could not start: ${(error as Error).message}`;
  }
  // Also after a refusal: "already running" (started from another tab) is a run to follow.
  window.setTimeout(refreshStatus, POLL_MS);
});

// --- 2. Ask ---

const questionBox = byId<HTMLTextAreaElement>("question");

for (const example of document.querySelectorAll<HTMLButtonElement>(".example")) {
  example.addEventListener("click", () => {
    questionBox.value = example.dataset.question ?? "";
    questionBox.focus();
  });
}

byId<HTMLFormElement>("ask").addEventListener("submit", async (event) => {
  event.preventDefault();
  const question = questionBox.value.trim();
  if (!question) return;
  askButton.disabled = true;
  askButton.textContent = "Thinking…";
  try {
    const response = await api<QueryResponse>("/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    });
    showAnswer(response);
  } catch (error) {
    const failure = (error as Error).message;
    showAnswer({ answer: "", mode: "vector_only", entities: [], relations: [], sources: [], warnings: [failure] });
  } finally {
    askButton.disabled = false;
    askButton.textContent = "Ask";
  }
});

// --- 3. Answer ---

/** The answer text, with every [n] turned into a link to source n. */
function answerNodes(answer: string): Node[] {
  return answer.split(/(\[\d+\])/).map((part) => {
    const citation = part.match(/^\[(\d+)\]$/);
    if (!citation) return document.createTextNode(part);
    const link = element("a", "citation", part) as HTMLAnchorElement;
    link.href = `#source-${citation[1]}`;
    return link;
  });
}

function sourceItem(source: Source): HTMLElement {
  const item = element("li", `source ${source.kind}`) as HTMLLIElement;
  item.id = `source-${source.n}`;
  item.value = source.n; // the list shows the source's own number, not its position
  item.append(element("span", "badge", source.kind === "graph" ? "Graph fact" : "Report text"));
  item.append(element("span", "label", source.label));
  if (source.fact) item.append(element("p", "fact", source.fact));
  item.append(element(source.kind === "graph" ? "blockquote" : "p", "text", source.text));
  return item;
}

function showAnswer(response: QueryResponse) {
  byId("result").hidden = false;
  const names = response.entities.map((entity) => entity.name).join(", ");
  const kinds = response.relations.map((relation) => relation.toLowerCase().replaceAll("_", " ")).join(", ");
  byId("mode").textContent =
    response.sources.length === 0
      ? ""
      : response.mode === "hybrid"
        ? `Graph + text search. Entities recognised in the question: ${names}.` +
          (kinds ? ` Facts looked for first: ${kinds}.` : "")
        : "Text search only: the question names no entity the graph knows.";
  byId("answer").replaceChildren(...answerNodes(response.answer));
  showNotes(byId("warnings"), response.warnings, "warning");
  byId("cited").replaceChildren(...response.sources.filter((source) => source.cited).map(sourceItem));
  byId("uncited").replaceChildren(...response.sources.filter((source) => !source.cited).map(sourceItem));
  byId("result").scrollIntoView({ behavior: "smooth" });
}

// --- Graph browser ---

async function loadEntities() {
  const entities = await api<Entity[]>("/graph/entities?limit=40");
  byId("graph").hidden = false;
  byId("entities").replaceChildren(
    ...entities.map((entity) => {
      const chip = element("button", "entity", `${entity.name} · ${entity.type}`) as HTMLButtonElement;
      chip.type = "button";
      chip.addEventListener("click", () => showEntity(entity.id));
      return chip;
    }),
  );
}

async function showEntity(id: string) {
  let detail: EntityDetail;
  try {
    detail = await api<EntityDetail>(`/graph/entities/${encodeURIComponent(id)}`);
  } catch (error) {
    byId("entity-detail").replaceChildren(element("p", "", `Could not load it: ${(error as Error).message}`));
    return;
  }
  const title = element("h3", "", `${detail.entity.name} — ${detail.facts.length} facts`);
  const list = element("ul", "facts");
  for (const fact of detail.facts) {
    const item = element("li");
    item.append(element("p", "fact", fact.statement));
    if (fact.evidence[0]) item.append(element("blockquote", "text", fact.evidence[0].quote));
    list.append(item);
  }
  byId("entity-detail").replaceChildren(title, list);
}

// --- Start ---

loadDocuments().catch((error) => (statusLine.textContent = `Backend not reachable: ${error.message}`));
void refreshStatus();
