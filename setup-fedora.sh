#!/usr/bin/env bash
# Configurare Fedora 45 KDE. Se rulează cu: sudo bash setup-fedora.sh
# Poate fi rulat de mai multe ori fără probleme.
set -uo pipefail
[[ $EUID -eq 0 && -n ${SUDO_USER:-} && $SUDO_USER != root ]] || { echo "Rulează cu: sudo bash setup-fedora.sh"; exit 1; }

U=$SUDO_USER
H=$(getent passwd "$U" | cut -d: -f6)
HERE=$(cd "$(dirname "$0")" && pwd)
exec > >(tee "$HERE/setup.log") 2>&1
ERR=()
step() { echo; echo "=== $* ==="; }
run() { "$@" || ERR+=("$*"); }
as_user() { runuser -l "$U" -c "$1"; }
# depozitul ChatGPT cere acceptarea unei chei; nu o acceptăm automat aici
DNF=(dnf -y --disablerepo=openai-chatgpt)

step "1. Al doilea SSD: montare la pornire în /mnt/date"
UUID=fa3b9f8d-fc3c-466f-ade6-65e71475887f
mkdir -p /mnt/date
if ! grep -q "$UUID" /etc/fstab; then
    cp -a /etc/fstab "/etc/fstab.bak-$(date +%F-%H%M%S)"
    echo "UUID=$UUID /mnt/date ext4 defaults,noatime,nofail,x-systemd.device-timeout=10s 0 2" >> /etc/fstab
fi
systemctl daemon-reload
mountpoint -q /mnt/date || run mount /mnt/date

step "2. Proiectele în home"
TARGET=/mnt/date/Proiecte/Proiecte
if [[ -d $TARGET && ! -L $H/Proiecte ]]; then
    # rmdir reușește doar dacă folderul e gol
    if [[ ! -e $H/Proiecte ]] || rmdir "$H/Proiecte"; then
        run as_user "ln -s $TARGET ~/Proiecte"
    else
        ERR+=("$H/Proiecte nu e gol, nu l-am înlocuit")
    fi
fi
[[ -e $H/Date || -L $H/Date ]] || run as_user "ln -s /mnt/date ~/Date"

step "3. RPM Fusion"
V=$(rpm -E %fedora)
for r in free nonfree; do
    rpm -q "rpmfusion-$r-release" >/dev/null 2>&1 ||
        run "${DNF[@]}" install "https://mirrors.rpmfusion.org/$r/fedora/rpmfusion-$r-release-$V.noarch.rpm"
done

step "4. Actualizare sistem"
run "${DNF[@]}" upgrade --refresh

step "5. Codecuri și accelerare video"
rpm -q ffmpeg-free >/dev/null 2>&1 && run "${DNF[@]}" swap ffmpeg-free ffmpeg --allowerasing
run "${DNF[@]}" update @multimedia --setopt=install_weak_deps=False --exclude=PackageKit-gstreamer-plugin
run "${DNF[@]}" install --skip-unavailable mesa-va-drivers-freeworld libva-utils gstreamer1-plugin-openh264

step "6. Unelte de programare"
run "${DNF[@]}" install --skip-unavailable \
    git git-lfs gh gcc gcc-c++ make cmake ninja-build gdb clang pkgconf-pkg-config \
    openssl-devel python3-devel python3-pip pipx uv golang \
    java-25-openjdk-devel maven nodejs nodejs-npm pnpm rustup \
    podman-compose android-tools sqlite ripgrep fd-find fzf jq htop btop nvtop radeontop adoptium-temurin-java-repository
run "${DNF[@]}" install --enablerepo='adoptium*' temurin-17-jdk temurin-21-jdk

step "7. Aplicații și jocuri"
run "${DNF[@]}" install --skip-unavailable smplayer mpv steam gamemode mangohud gamescope

step "8. Rust și pnpm pentru $U"
command -v rustup-init >/dev/null && [[ ! -x $H/.cargo/bin/cargo ]] && run as_user "rustup-init -y"
mountpoint -q /mnt/date && command -v pnpm >/dev/null && run as_user "pnpm config set store-dir /mnt/date/.pnpm-store"

step "9. Agenți AI: Claude Code și Antigravity CLI (instalatoarele oficiale)"
[[ -x $H/.local/bin/claude ]] || run as_user "set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash"
[[ -x $H/.local/bin/agy ]] || run as_user "set -o pipefail; curl -fsSL https://antigravity.google/cli/install.sh | bash"

step "10. Discul vechi (HDD): doar citire, ca să vedem ce e pe el"
for p in 0EA8E9FDA8E9E2E7 DA14DFF514DFD29D edbd883b-68ed-4e72-b0aa-5b8d1c19e912; do
    dev=$(blkid -U "$p") || continue
    tmp=$(mktemp -d)
    opts=ro; [[ $(blkid -o value -s TYPE "$dev") == ext4 ]] && opts=ro,noload
    if mount -o "$opts" "$dev" "$tmp"; then
        echo "--- $dev"; df -h "$tmp" | tail -1; ls -A "$tmp"
        umount "$tmp"
    fi
    rmdir "$tmp"
done

step "REZULTAT"
findmnt /mnt/date
ls -ld "$H/Proiecte" "$H/Date"
if ((${#ERR[@]})); then echo "Pași cu probleme:"; printf ' - %s\n' "${ERR[@]}"; else echo "Totul a mers. Repornește calculatorul."; fi
