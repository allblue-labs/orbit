# Perfil padrão dos containers do k3s (containerd), carregado no boot antes
# do k3s. O containerd só gera o próprio perfil quando nenhum com este nome
# está carregado — então passa a usar este.
#
# Igual ao modelo do containerd, com uma correção: no Ubuntu 26.04
# (AppArmor 5) os processos dos containers recebem o rótulo empilhado
# "cri-containerd.apparmor.d//&unconfined". O modelo original só aceita
# sinais do rótulo exato, e processos do MESMO container (ex.: Postgres)
# ficam impedidos de se sinalizar. As regras de sinal/ptrace abaixo aceitam
# as duas formas do rótulo; o restante é idêntico ao original.
abi <abi/3.0>,
#include <tunables/global>

profile cri-containerd.apparmor.d flags=(attach_disconnected,mediate_deleted) {
  #include <abstractions/base>

  network,
  capability,
  file,
  umount,
  # Processos do host (privilegiados) podem sinalizar os containers.
  signal (receive) peer=unconfined,
  # runc/crun podem sinalizar os containers.
  signal (receive) peer=runc,
  signal (receive) peer=crun,
  # Processos do container sinalizam entre si (rótulo exato ou empilhado).
  signal (send,receive) peer=cri-containerd.apparmor.d,
  signal (send,receive) peer=cri-containerd.apparmor.d//&unconfined,

  deny @{PROC}/* w,
  deny @{PROC}/{[^1-9],[^1-9][^0-9],[^1-9s][^0-9y][^0-9s],[^1-9][^0-9][^0-9][^0-9/]*}/** w,
  deny @{PROC}/sys/[^k]** w,
  deny @{PROC}/sys/kernel/{?,??,[^s][^h][^m]**} w,
  deny @{PROC}/sysrq-trigger rwklx,
  deny @{PROC}/kcore rwklx,

  deny mount,

  deny /sys/[^f]*/** wklx,
  deny /sys/f[^s]*/** wklx,
  deny /sys/fs/[^c]*/** wklx,
  deny /sys/fs/c[^g]*/** wklx,
  deny /sys/fs/cg[^r]*/** wklx,
  deny /sys/firmware/** rwklx,
  deny /sys/devices/virtual/powercap/** rwklx,
  deny /sys/kernel/security/** rwklx,

  ptrace (trace,read,tracedby,readby) peer=cri-containerd.apparmor.d,
  ptrace (trace,read,tracedby,readby) peer=cri-containerd.apparmor.d//&unconfined,
}
