# -*- coding: utf-8 -*-
# Feature toggles: add site_enroll capability + site features card in settings
import io

def patch(path, pairs):
    with io.open(path, "r", encoding="utf-8") as f:
        s = f.read()
    for old, new in pairs:
        n = s.count(old)
        if n != 1:
            raise SystemExit(f"MISMATCH in {path}: expected 1 of {old[:70]!r}, found {n}")
        s = s.replace(old, new)
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(s)
    print(f"OK {path}: {len(pairs)} replacement(s)")

# ============ 1) capabilities.ts — site_enroll in type + catalog ============
caps = "src/lib/capabilities.ts"
patch(caps, [
    (
        '  | "site_services";',
        '  | "site_services"\n  | "site_enroll";',
    ),
    (
        '''  site_services: {
    label: "الموقع: الخدمات والمكتبة",
    desc: "قسم الخدمات (كتب، أكواد، مكتبة، ورش) ومواعيدها في الموقع العام.",
    group: "site",
    defaultEnabled: true,
  },
};''',
        '''  site_services: {
    label: "الموقع: الخدمات والمكتبة",
    desc: "قسم الخدمات (كتب، أكواد، مكتبة، ورش) ومواعيدها في الموقع العام.",
    group: "site",
    defaultEnabled: true,
  },
  site_enroll: {
    label: "الموقع: الحجز والتسجيل أونلاين",
    desc: "الزائر يدوس على أي مدرس في موقع السنتر ويحجز — فورم بيانات سريع، الطالب بيتسجل في النظام فورًا، والاستقبال (الكاشير) والمدير بيوصله إشعار لحظي. لو الطالب مسجل بالفعل مبيتكررش — الطلب بيوصل برضه لتثبيت مجموعاته.",
    group: "site",
    defaultEnabled: true,
  },
};''',
    ),
])

# ============ 2) settings-attendance.tsx — site features card ============
sa = "src/components/nokhba/settings-attendance.tsx"
patch(sa, [
    # imports: Globe + UserPlus icons
    (
        '''  GraduationCap, MessageCircle, Wallet, BookOpen,
} from "lucide-react";''',
        '''  GraduationCap, MessageCircle, Wallet, BookOpen, Globe, UserPlus,
} from "lucide-react";''',
    ),
    # singleTenant state
    (
        '''  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);''',
        '''  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);
  // نسخة السنتر المفردة؟ — بتحدد ظهور مفتاح «الحجز والتسجيل أونلاين»
  // (فلو التسجيل من الموقع فايدة النسخ المباعة بس — المنصة الأساسية بتخفي المفتاح)
  const [singleTenant, setSingleTenant] = useState(false);''',
    ),
    # capture singleTenant from GET response
    (
        '''    api<{ capabilities: CapabilityMap }>("/api/center/capabilities", { silent: true })
      .then((d) => setCaps(d.capabilities))
      .catch(() => {});''',
        '''    api<{ capabilities: CapabilityMap; singleTenant?: boolean }>("/api/center/capabilities", { silent: true })
      .then((d) => { setCaps(d.capabilities); setSingleTenant(!!d.singleTenant); })
      .catch(() => {});''',
    ),
    # siteCaps filter (site_enroll only in single-tenant copies)
    (
        '''  const studentCaps = CAPABILITY_KEYS.filter((k) => CAPABILITY_CATALOG[k].group === "students");
  const staffCaps = CAPABILITY_KEYS.filter((k) => CAPABILITY_CATALOG[k].group === "staff");''',
        '''  const studentCaps = CAPABILITY_KEYS.filter((k) => CAPABILITY_CATALOG[k].group === "students");
  const staffCaps = CAPABILITY_KEYS.filter((k) => CAPABILITY_CATALOG[k].group === "staff");
  // مفاتيح الموقع العام — site_enroll يظهر في نسخ السنترات المباعة بس
  const siteCaps = CAPABILITY_KEYS.filter(
    (k) => CAPABILITY_CATALOG[k].group === "site" && (k !== "site_enroll" || singleTenant),
  );''',
    ),
    # site features card — after staff caps card
    (
        '''      {/* ============ أجهزة الحضور (شاشة QR) ============ */}''',
        '''      {/* ============ ميزات موقع السنتر على النت ============ */}
      <SectionCard
        title="موقع السنتر على النت — الصفحة العامة"
        icon={<Globe className="w-4 h-4 nk-brand-text" />}
        action={<InfoIcon text="الميزات اللي بتظهر للزوار في موقع السنتر على دومينك. اقفل أي ميزة تختفي من الموقع فورًا. والتسجيل الأونلاين: أول ما حد يبعت طلب حجز بيوصلك إشعار لحظي إنت والاستقبال." />}
      >
        <div className="space-y-2">
          {siteCaps.map((k) => (
            <CapRow key={k} capKey={k} caps={caps} busy={busyKey === k} onToggle={(v) => patch(k, v)} onConfig={(c) => patch(k, undefined, c)} />
          ))}
        </div>
      </SectionCard>

      {/* ============ أجهزة الحضور (شاشة QR) ============ */}''',
    ),
    # icon for site_enroll
    (
        '''  site_payments: <Wallet className="w-4 h-4" />,
  site_services: <BookOpen className="w-4 h-4" />,
};''',
        '''  site_payments: <Wallet className="w-4 h-4" />,
  site_services: <BookOpen className="w-4 h-4" />,
  site_enroll: <UserPlus className="w-4 h-4" />,
};''',
    ),
])

print("ALL DONE")
