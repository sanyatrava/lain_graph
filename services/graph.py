"""Преобразование нормализованных результатов в прежний формат nodes/links."""

from __future__ import annotations

from typing import Any






class GraphBuilder:
    def __init__(self) -> None:
        self.nodes: list[dict[str, Any]] = []
        self.links: list[dict[str, str]] = []
        self._node_index: dict[str, dict[str, Any]] = {}
        self._link_keys: set[tuple[str, str, str]] = set()

    def add_node(
        self,
        node_id: str,
        label: str,
        group: str,
        title: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        if node_id in self._node_index:
            node = self._node_index[node_id]
            if title:
                node.setdefault("title", title)
                node.setdefault("description", title)
            if details:
                node.setdefault("details", {}).update(details)
            return

        node = {"id": node_id, "label": label, "group": group}
        if title:
            node["title"] = title
            node["description"] = title
        if details:
            node["details"] = details.copy()

        self.nodes.append(node)
        self._node_index[node_id] = node

    def update_node(self,
        node_id: str,
        details: dict[str, Any] | None = None,
        *,
        label: str | None = None,
        group: str | None = None,
        title: str | None = None,
    ) -> None:
        node = self._node_index.get(node_id)
        if node is None:
            return
        if label is not None:
            node["label"] = label
        if group is not None:
            node["group"] = group
        if title is not None:
            node["title"] = title
            node["description"] = title
        if details:
            node.setdefault("details", {}).update(details)


    def add_link(self, source: str, target: str, label: str) -> None:
        key = (source, target, label)
        if key in self._link_keys:
            return
        self._link_keys.add(key)
        self.links.append({"source": source, "target": target, "label": label})

    def build(self) -> dict[str, Any]:
        return {"nodes": self.nodes, "links": self.links}
    
    
    
    
def _add_subdomains_to_graph(graph: GraphBuilder, domain: str, subdomain_data: dict) -> None:
    resolved = [r for r in subdomain_data.get("resolved", []) if r.get("domain") != domain]
    unresolved = [r for r in subdomain_data.get("unresolved", []) if r.get("domain") != domain]

    if resolved or unresolved:
        root_id = f"ct_root:{domain}"
        graph.add_node(root_id, "Доменная структура (crt.sh)", "subdomain", title="Поддомены из сертификатов")
        graph.add_link(domain, root_id, "OSINT")

        for record in resolved:
            name = record["domain"]
            ips_str = ", ".join(record.get("ips", []))
            cert_status = record.get("certificate_status")

            if cert_status == "expired":
                graph.add_node(
                    name,
                    name,
                    "expired",
                    title=f"Сертификат истёк. IP: {ips_str}" if ips_str else "Сертификат истёк",
                    details={"dns_status": "resolved", "ips": record.get("ips", []), "certificate_status": "expired"},
                )
                graph.add_link(root_id, name, "Expired")
            else:
                # По умолчанию ставим "subdomain", потом _enrich_with_http_probe раскидает на redirect и dev
                graph.add_node(
                    name,
                    name,
                    "subdomain",
                    title=f"Активный поддомен. IP: {ips_str}" if ips_str else "Активный поддомен",
                    details={"dns_status": "resolved", "ips": record.get("ips", []), "certificate_status": cert_status},
                )
                graph.add_link(root_id, name, "Sub")

        for record in unresolved:
            name = record["domain"]
            graph.add_node(
                name,
                name,
                "stale",
                title="Потенциально заброшенный поддомен. Рекомендуется аудит DNS-зон.",
                details={"dns_status": "unresolved", "certificate_status": record.get("certificate_status")},
            )
            graph.add_link(root_id, name, "Stale")


def build_dns_graph(domain: str, dns_data: dict, mail_data: dict, subdomain_data: dict) -> GraphBuilder:
    graph = GraphBuilder()
    graph.add_node(domain, domain, "root")

    records = dns_data.get("records", {})

    # A / AAAA корневого домена.
    for record_type in ("A", "AAAA"):
        for ip in records.get(record_type, []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(domain, ip, record_type)

    # CNAME.
    for target in records.get("CNAME", []):
        graph.add_node(target, target, "domain")
        graph.add_link(domain, target, "CNAME")

    # NS и их IP.
    for ns in dns_data.get("nameservers", []):
        host = ns["host"]
        graph.add_node(host, f"NS: {host}", "ns")
        graph.add_link(domain, host, "NS")
        for ip in ns.get("ips", []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(host, ip, "A/AAAA")

    # MX и их IP.
    for mx in mail_data.get("mx", []):
        host = mx["host"]
        graph.add_node(
            host,
            f"MX: {host} (prio:{mx.get('preference')})",
            "mx",
            details={"preference": mx.get("preference")},
        )
        graph.add_link(domain, host, "MX")
        for ip in mx.get("ips", []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(host, ip, "A/AAAA")

    # SPF: отдельные сущности CIDR и include-домены.
    for index, spf in enumerate(mail_data.get("spf", [])):
        spf_id = f"SPF_{domain}_{index}"
        graph.add_node(spf_id, "Политика SPF", "security", title=spf["raw"])
        graph.add_link(domain, spf_id, "SPF")

        for mechanism in spf.get("mechanisms", []):
            kind = mechanism["type"]
            value = mechanism.get("value")
            if not value:
                continue

            if kind in ("ip4", "ip6"):
                node_id = f"spf_net:{value}"
                graph.add_node(
                    node_id, value, "ip",
                    title=f"SPF разрешает отправку с сети {value}",
                    details={"entity_type": "network", "qualifier": mechanism.get("qualifier")},
                )
                graph.add_link(spf_id, node_id, kind)
            elif kind in ("include", "redirect", "exists"):
                node_id = f"spf_domain:{value}"
                graph.add_node(
                    node_id, value, "domain",
                    title=f"SPF {kind}: {value}",
                    details={"spf_mechanism": kind},
                )
                graph.add_link(spf_id, node_id, kind)

    # Поддомены из crt.sh
    _add_subdomains_to_graph(graph, domain, subdomain_data)


    return graph


