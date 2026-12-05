"""The knowledge graph: entities as nodes, relations as edges, every edge carrying its evidence.

NetworkX in memory, one JSON file on disk. The interesting part is entity resolution — deciding
that "NVIDIA Corporation", "Nvidia" and "the Company" (in NVIDIA's own report) are one node:

1. the extraction prompt already turns "we" / "the Company" into the issuer's name;
2. a name is reduced to a key: lower case, no punctuation, no legal suffix ("Inc.", "Corp.");
3. the four issuers have an alias table (from `filings.py`), so "Advanced Micro Devices" -> AMD;
4. reports introduce their own short names — "GlobalFoundries Inc. (GF)" — and those are learned,
   so a later "GF" is the same company;
5. a person named only by surname ("Mr. Huang") joins the one full-named person with that surname.
"""

import json
import re
from collections import Counter
from pathlib import Path

import networkx as nx

from app.extraction import BatchResult
from app.models import Entity, EntityType, Evidence, Fact, Filing

LEGAL_SUFFIXES = {
    "inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "llc", "lp",
    "plc", "nv", "bv", "sa", "se", "ag", "gmbh", "kk", "pte", "holding", "holdings", "group",
}  # fmt: skip
# "GlobalFoundries Inc. (GF)" or 'ASML Holding N.V. ("ASML")': a full name, then its short name.
SHORT_NAME = re.compile(r"""^(.+?)\s*\(\s*["“']?([^()"”']+)["”']?\s*\)$""")
NOT_A_SHORT_NAME = {"company", "registrant", "issuer", "parent", "group"}
HONORIFICS = {"mr", "mrs", "ms", "dr", "prof", "sir"}
MIN_ALIAS_CHARS = 3  # shorter names ("AI", "5G") match too much of a question


def _words(name: str) -> list[str]:
    name = re.sub(r"['’]s\b", "", name.lower())  # possessive: "Intel's" -> "intel"
    name = re.sub(r"[.'’]", "", name)  # "N.V." -> "nv", "U.S." -> "us", "Int'l" -> "intl"
    return re.sub(r"[^a-z0-9& ]+", " ", name).split()


def split_short_name(name: str) -> tuple[str, str | None]:
    """ "GlobalFoundries Inc. (GF)" -> ("GlobalFoundries Inc.", "GF"); a plain name -> (name, None)."""
    match = SHORT_NAME.match(name.strip())
    return (match.group(1), match.group(2).strip()) if match else (name, None)


def canonical_key(name: str, entity_type: EntityType, aliases: dict[str, str]) -> str:
    """`aliases` maps the key of another name of a company to the key of its node."""
    if entity_type == "Company":
        words = _words(split_short_name(name)[0])
        while len(words) > 1 and words[-1] in LEGAL_SUFFIXES:
            words.pop()
        key = " ".join(words)
        return aliases.get(key, key)
    words = _words(name)
    if entity_type == "Person":
        words = [word for word in words if word not in HONORIFICS]
    return " ".join(words)


class KnowledgeGraph:
    def __init__(self, filings: list[Filing]):
        self.graph = nx.MultiDiGraph()
        self._aliases: dict[str, str] = {}
        self._issuer_cik: dict[str, int] = {}
        self._issuer_name: dict[str, str] = {}
        for filing in filings:
            issuer_key = canonical_key(filing.company, "Company", {})
            self._issuer_cik[issuer_key] = filing.cik
            self._issuer_name[issuer_key] = filing.company
            for name in [filing.company, *filing.aliases]:
                self._aliases[canonical_key(name, "Company", {})] = issuer_key

    # --- building ---

    def learn_short_names(self, company_names: list[str]) -> None:
        """Register the short names the reports themselves introduce: "Full Name (SHORT)".

        Called with every company name before the graph is built, so the order in which the two
        forms appear does not matter. A short name given to two different companies is ambiguous
        and is not learned.
        """
        owners: dict[str, set[str]] = {}
        for name in company_names:
            full, short = split_short_name(name)
            if short is None or " ".join(_words(short)).removeprefix("the ") in NOT_A_SHORT_NAME:
                continue
            full_key = canonical_key(full, "Company", self._aliases)
            short_key = canonical_key(short, "Company", {}).removeprefix("the ")  # (the "IEEE") -> ieee
            if short_key and short_key != full_key:
                owners.setdefault(short_key, set()).add(full_key)
        for short_key, full_keys in owners.items():
            if len(full_keys) == 1 and short_key not in self._aliases:
                self._aliases[short_key] = next(iter(full_keys))

    def _add_entity(self, name: str, entity_type: EntityType, chunk_ids: list[str]) -> str | None:
        key = canonical_key(name, entity_type, self._aliases)
        if not key:
            return None
        node_id = f"{entity_type.lower()}:{key}"
        if node_id not in self.graph:
            self.graph.add_node(node_id, type=entity_type, names=Counter(), mentions=[])
        node = self.graph.nodes[node_id]
        node["names"][name.strip()] += 1
        node["mentions"].extend(chunk_id for chunk_id in chunk_ids if chunk_id not in node["mentions"])
        return node_id

    def add_batch(self, result: BatchResult) -> None:
        for entity in result.entities:
            self._add_entity(entity.name, entity.type, entity.chunk_ids)
        for relation in result.relations:
            source = self._add_entity(relation.source.name, relation.source.type, [relation.evidence.chunk_id])
            target = self._add_entity(relation.target.name, relation.target.type, [relation.evidence.chunk_id])
            if source is None or target is None or source == target:
                continue
            self._add_edge(source, target, relation.relation, relation.detail, [relation.evidence.model_dump()])

    def _add_edge(self, source: str, target: str, relation: str, detail: str | None, evidence: list[dict]) -> None:
        # One edge per (source, relation, target); a relation stated in several places — or in
        # several companies' reports — collects all its evidence on that edge.
        if not self.graph.has_edge(source, target, key=relation):
            self.graph.add_edge(source, target, key=relation, detail=detail, evidence=[])
        edge = self.graph.edges[source, target, relation]
        edge["detail"] = edge["detail"] or detail
        edge["evidence"].extend(item for item in evidence if item not in edge["evidence"])

    def merge_surname_only_people(self) -> None:
        """ "Mr. Huang" -> "Jensen Huang", when exactly one longer-named person ends with that name.

        The short name may be two words ("Ms. Miller Boise" -> "April Miller Boise"). Longer names
        are handled first, so "Miller Boise" has joined its person before "Boise" is looked at.
        """

        def is_person(node: str) -> bool:
            return self.graph.nodes[node]["type"] == "Person"

        people = [node for node in self.graph.nodes if is_person(node)]
        for node in sorted(people, key=lambda node: (-node.count(" "), node)):
            ending = " " + node.split(":", 1)[1]
            matches = [other for other in self.graph.nodes if is_person(other) and other.endswith(ending)]
            if len(matches) == 1:
                self._merge_into(node, matches[0])

    def _merge_into(self, duplicate: str, kept: str) -> None:
        data = self.graph.nodes[duplicate]
        self.graph.nodes[kept]["names"].update(data["names"])
        self.graph.nodes[kept]["mentions"].extend(
            m for m in data["mentions"] if m not in self.graph.nodes[kept]["mentions"]
        )
        for source, _, key, edge in list(self.graph.in_edges(duplicate, keys=True, data=True)):
            self._add_edge(source, kept, key, edge["detail"], edge["evidence"])
        for _, target, key, edge in list(self.graph.out_edges(duplicate, keys=True, data=True)):
            self._add_edge(kept, target, key, edge["detail"], edge["evidence"])
        self.graph.remove_node(duplicate)

    # --- reading ---

    def _name(self, node_id: str) -> str:
        key = node_id.split(":", 1)[1]
        if self.graph.nodes[node_id]["type"] == "Company" and key in self._issuer_name:
            return self._issuer_name[key]  # an issuer keeps its short name whatever the reports call it
        return self.graph.nodes[node_id]["names"].most_common(1)[0][0]

    def entity(self, node_id: str) -> Entity:
        data = self.graph.nodes[node_id]
        key = node_id.split(":", 1)[1]
        return Entity(
            id=node_id,
            name=self._name(node_id),
            type=data["type"],
            aliases=sorted(data["names"]),
            mentions=data["mentions"],
            cik=self._issuer_cik.get(key) if data["type"] == "Company" else None,
        )

    def entities(self, entity_type: EntityType | None = None) -> list[Entity]:
        nodes = [node for node, data in self.graph.nodes(data=True) if entity_type in (None, data["type"])]
        return sorted((self.entity(node) for node in nodes), key=lambda entity: -len(entity.mentions))

    def _fact(self, source: str, target: str, relation: str) -> Fact:
        edge = self.graph.edges[source, target, relation]
        return Fact(
            source_id=source,
            source=self._name(source),
            relation=relation,
            target_id=target,
            target=self._name(target),
            detail=edge["detail"],
            evidence=[Evidence(**item) for item in edge["evidence"]],
        )

    def facts(self) -> list[Fact]:
        return [self._fact(source, target, key) for source, target, key in self.graph.edges(keys=True)]

    def facts_about(self, node_id: str) -> list[Fact]:
        """Every edge that touches the node, in either direction (one hop)."""
        edges = [*self.graph.in_edges(node_id, keys=True), *self.graph.out_edges(node_id, keys=True)]
        return [self._fact(source, target, key) for source, target, key in edges]

    def facts_connecting(self, first: str, second: str) -> list[Fact]:
        """Edges from each of two nodes to the neighbours they share (two hops): the indirect links."""
        undirected = self.graph.to_undirected(as_view=True)
        shared = set(undirected[first]) & set(undirected[second])
        facts: list[Fact] = []
        for node in (first, second):
            facts.extend(fact for fact in self.facts_about(node) if {fact.source_id, fact.target_id} & shared)
        return facts

    def link(self, question: str) -> list[str]:
        """Find the graph entities a question names: whole-word match on any known name.

        Deterministic and explainable; it misses paraphrases ("the Taiwanese foundry"), which is
        when the engine falls back to text search alone. Only connected entities are returned.
        """
        padded = f" {' '.join(_words(question))} "

        def surname(node: str) -> str:
            return node.split(":", 1)[1].rsplit(" ", 1)[-1]

        surname_owners = Counter(
            surname(node) for node, data in self.graph.nodes(data=True) if data["type"] == "Person"
        )
        found: list[tuple[int, str]] = []
        for node, data in self.graph.nodes(data=True):
            if self.graph.degree(node) == 0:
                continue
            aliases = {node.split(":", 1)[1], *(" ".join(_words(name)) for name in data["names"])}
            if data["type"] == "Company":
                aliases |= {alias for alias, key in self._aliases.items() if key == node.split(":", 1)[1]}
            if data["type"] == "Person" and surname_owners[surname(node)] == 1:
                aliases.add(surname(node))  # "Huang" finds Jensen Huang while no other Huang is known
            matched = [alias for alias in aliases if len(alias) >= MIN_ALIAS_CHARS and f" {alias} " in padded]
            if matched:
                found.append((max(len(alias) for alias in matched), node))
        # A longer match is more specific: "nvidia geforce" beats "nvidia".
        return [node for _, node in sorted(found, key=lambda item: (-item[0], item[1]))]

    # --- persistence ---

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "aliases": self._aliases,
            "nodes": [
                {"id": node, "type": data["type"], "names": dict(data["names"]), "mentions": data["mentions"]}
                for node, data in self.graph.nodes(data=True)
            ],
            "edges": [
                {"source": source, "target": target, "relation": key, **data}
                for source, target, key, data in self.graph.edges(keys=True, data=True)
            ],
        }
        path.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")

    def load(self, path: Path) -> None:
        payload = json.loads(path.read_text(encoding="utf-8"))
        self.graph.clear()
        self._aliases = payload["aliases"]
        for node in payload["nodes"]:
            self.graph.add_node(node["id"], type=node["type"], names=Counter(node["names"]), mentions=node["mentions"])
        for edge in payload["edges"]:
            self.graph.add_edge(
                edge["source"], edge["target"], key=edge["relation"], detail=edge["detail"], evidence=edge["evidence"]
            )
