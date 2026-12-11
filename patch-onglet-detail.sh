#!/usr/bin/env bash
# Ajoute l'onglet "Détail patient" à la navigation (comme dans les maquettes) et un sélecteur de patient.
# À lancer depuis la RACINE du dépôt :  bash patch-onglet-detail.sh
# Sûr à relancer : les modifications déjà faites sont détectées et ignorées.
set -euo pipefail

if [ ! -d apps/web/src ]; then
  echo "✘ Lancez ce script depuis la racine du dépôt." >&2
  exit 1
fi

python3 - <<'PY'
import pathlib, re, sys, textwrap

failed = 0


def edit(path, marker, snippet, mode, anchor, blank_after=False):
    """Idempotent edit. The anchor is matched on a single line, ignoring indentation."""
    global failed
    p = pathlib.Path(path)
    if not p.exists():
        print(f"✘ {path} : fichier introuvable")
        failed += 1
        return
    s = p.read_text()
    if marker in s:
        print(f"• {path} : déjà appliqué ({marker[:40]})")
        return
    lines = s.split("\n")
    hits = [i for i, l in enumerate(lines) if l.strip() == anchor.strip()]
    if len(hits) != 1:
        print(f"✘ {path} : point d'ancrage introuvable ou ambigu ({anchor.strip()[:60]}) → à faire à la main")
        failed += 1
        return
    i = hits[0]
    indent = re.match(r"\s*", lines[i]).group(0)
    block = textwrap.dedent(snippet).strip("\n").split("\n")
    block = [(indent + l) if l.strip() else l for l in block]
    if blank_after:
        block.append("")
    if mode == "before":
        lines[i:i] = block
    elif mode == "after":
        lines[i + 1:i + 1] = block
    elif mode == "replace":
        lines[i:i + 1] = block
    p.write_text("\n".join(lines))
    print(f"✔ {path}")


WEB = "apps/web/src/app/"

# 1. Le patient consulté est mémorisé : l'onglet y revient.
edit(WEB + "core/monitors.store.ts", "selectedDevice",
     "/** Last patient opened on the detail screen: the \"Détail patient\" tab goes back to it. */\n"
     "readonly selectedDevice = signal<string | null>(null);",
     "after", "readonly loaded = signal(false);")

# 2. Cible de l'onglet : patient consulté, sinon un patient en alarme (critique d'abord), sinon le premier moniteur.
edit(WEB + "app.ts", "detailTarget",
     """
     /** Target of the "Détail patient" tab: the patient last opened, else one in alarm, else the first monitor. */
     protected readonly detailTarget = computed(() => {
       const active = this.store.alarms().filter((a) => a.active);
       return (
         this.store.selectedDevice() ??
         active.find((a) => a.severity === 'critical')?.deviceId ??
         active[0]?.deviceId ??
         this.store.monitors()[0]?.deviceId ??
         'MON-001'
       );
     });
     """,
     "after", "protected readonly alarmCount = computed(() => this.store.alarms().filter((a) => a.active).length);")

# 3. L'onglet, entre "Vue d'ensemble" et "Alarmes et seuils" (ordre des maquettes).
edit(WEB + "app.html", "Détail patient",
     """<a [routerLink]="['/patient', detailTarget()]" routerLinkActive="active">Détail patient</a>""",
     "before", """<a routerLink="/alarmes" routerLinkActive="active">""")

# 4. Écran détail : mémoriser le patient, et pouvoir en changer sans repasser par la vue d'ensemble.
page = WEB + "pages/patient/patient.page.ts"
edit(page, "ActivatedRoute, Router, RouterLink",
     "import { ActivatedRoute, Router, RouterLink } from '@angular/router';",
     "replace", "import { ActivatedRoute, RouterLink } from '@angular/router';")
edit(page, "private readonly router",
     "private readonly router = inject(Router);",
     "after", "private readonly commands = inject(CommandsService);")
edit(page, "selectedDevice.set",
     """
     // Remember the patient: the "Détail patient" tab in the navigation comes back to it.
     effect(() => {
       const id = this.deviceId();
       if (id) untracked(() => this.store.selectedDevice.set(id));
     });
     """,
     "before", "const tick = setInterval(() => this.now.set(Date.now()), 1000);", blank_after=True)
edit(page, "protected go(",
     """
     protected go(e: Event): void {
       void this.router.navigate(['/patient', (e.target as HTMLSelectElement).value]);
     }
     """,
     "before", "protected onAcked(): void {", blank_after=True)
edit(page, "(change)=\"go($event)\"",
     """
     <label>
       Patient :
       <select (change)="go($event)">
         @for (m of store.monitors(); track m.deviceId) {
           <option [value]="m.deviceId" [selected]="m.deviceId === deviceId()">{{ m.patientId }} · {{ m.deviceId }}</option>
         }
       </select>
     </label>
     """,
     "before", """<span class="muted hint">Survolez une courbe pour lire une valeur précise</span>""")

if failed:
    print(f"\n{failed} modification(s) à faire à la main (voir ✘ ci-dessus).")
    sys.exit(1)
PY

echo
echo "Terminé. Vérifiez : git diff"
echo "Puis : npm test -w @starter/web -- --no-watch"
