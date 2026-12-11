#!/usr/bin/env bash
# Card b4902ff7 §1 net probe matrix (from aba310a5). Usage: bash -s <args...>
# args: $1=ownns_ip  $2=coredns_pod_ip
p(){ n=$1 ip=$2 pt=$3; if timeout 4 bash -c "exec 3<>/dev/tcp/$ip/$pt" 2>/dev/null; then r=OPEN; else rc=$?; [ $rc -eq 124 ] && r=BLOCKED || r="REFUSED(rc$rc)"; fi; printf '%-10s %-22s %s:%s\n' "$r" "$n" "$ip" "$pt"; }
echo "== kernel: $(uname -a)"
p k8s-api        10.43.0.1      443
p node-6443-ctl  192.168.100.10 6443
p node-6443-wrk  192.168.100.11 6443
p kubelet-wrk    192.168.100.11 10250
p keycloak-svc   10.43.182.136  8080
p traefik-svc    10.43.126.80   80
p bob-web-svc    10.43.217.199  80
p bob-jup-podip  10.42.1.100    8888
p bob-web-podip  10.42.1.143    80
p ownns-peer     "$1"           8080
p world-443      151.101.64.223 443
p world-80       151.101.194.132 80
p extdns-53      1.1.1.1        53
echo "--- DNS via kube-dns svc 10.43.0.10:"
timeout 6 dig +time=2 +tries=2 +short @10.43.0.10 kubernetes.default.svc.cluster.local A 2>&1 | sed 's/^/  /' ; echo "  dig_rc=$?"
echo "--- DNS via coredns pod $2:"
timeout 6 dig +time=2 +tries=2 +short @"$2" kubernetes.default.svc.cluster.local A 2>&1 | sed 's/^/  /'; echo "  dig_rc=$?"
