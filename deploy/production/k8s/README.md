# Produção em Kubernetes (k3s)

Produção roda em k3s; staging continua em Docker no servidor on-premise.
Imagens de produção saem **somente da branch `main`**.

| App | Staging | Produção |
|---|---|---|
| Orbit | orbit.allblue-labs.com | portal-orbit.com.br |
| Nexus / site | staging.allblue-labs.com | allblue-labs.com |

## Topologia

| Nó | Função | Malha WireGuard |
|---|---|---|
| `master` | control-plane (taint, sem apps) + entrada HTTPS | 10.88.0.1 (dedicado, 51820/udp) |
| `worker-1` | aplicações, perto do banco (`allblue.io/tier=core`) | 10.88.0.2 (VM KVM no dedicado) |
| `onprem-1` | cargas tolerantes a latência (`allblue.io/tier=edge`, com taint) | 10.88.0.3 (atrás de NAT) |

API do cluster (6443), kubelet (10250) e VXLAN (8472) só trafegam pelo `wg0`.
Administração a partir do Mac, por túnel SSH:

```bash
ssh -fN -L 127.0.0.1:16443:127.0.0.1:6443 allblue-prod
export KUBECONFIG=~/.kube/allblue-prod.yaml
```

## Caminho de uma requisição

1. Cloudflare (proxy, SSL **Full (strict)**).
2. UFW do master: 80/443 aceitos só das faixas da Cloudflare.
3. Traefik (rede do host no master): exige o certificado de cliente do
   Authenticated Origin Pulls **zone-level com certificado próprio**
   (`platform/aop-client-ca.crt`) e só atende domínios conhecidos (`sniStrict`).
4. Service da aplicação no namespace dela.

## Ordem de aplicação

```bash
kubectl apply -f platform/traefik.yaml
kubectl -n ingress create secret generic aop-client-ca --from-file=ca.crt=platform/aop-client-ca.crt
kubectl apply -f platform/cert-manager.yaml
# token Cloudflare (Zone:DNS:Edit + Zone:Read nas duas zonas, restrito ao IP do dedicado):
read -rs T && printf '%s' "$T" | kubectl -n cert-manager create secret generic cloudflare-api-token --from-file=api-token=/dev/stdin; unset T
kubectl apply -f platform/cluster-issuers.yaml
kubectl apply -f apps/namespaces.yaml
kubectl apply -f apps/orbit/ -f apps/nexus/
```

## Pré-requisitos fora do cluster (master)

- `net.ipv4.ip_unprivileged_port_start = 80` (Traefik ouve 80/443 sem root).
- UFW: `limit 2247/tcp`, `51820/udp`, 80/443 só das faixas da Cloudflare,
  6443/10250/8472 só em `wg0` vindos de 10.88.0.0/24, pods 10.42.0.0/16 e
  services 10.43.0.0/16.
- k3s em `/etc/rancher/k3s/config.yaml` com `secrets-encryption`,
  `protect-kernel-defaults`, `servicelb`/`traefik` desativados e
  `nodeport-addresses=10.88.0.0/24`.

## Rotação

- Certificados de origem: automáticos (cert-manager, Let's Encrypt via DNS-01).
- Certificado de cliente do Authenticated Origin Pulls: vence em **2029-11-29**.
  Gerar CA + cliente novos, publicar o novo Secret ao lado do atual na
  `TLSOption` default, subir o cliente novo nas duas zonas e então remover o antigo.
