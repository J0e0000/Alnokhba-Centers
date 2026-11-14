# توسيع RoomsDialog في schedule.tsx: سعة + ملاحظة لكل قاعة (استقبال/مدير)
import re, sys

P = "src/components/nokhba/schedule.tsx"
src = open(P, encoding="utf-8").read()

def rep(old, new, n=1):
    global src
    c = src.count(old)
    if c != n:
        sys.exit(f"ANCHOR COUNT {c} != {n}: {old[:60]!r}")
    src = src.replace(old, new)

# 1) نوع Room: note اختيارية
rep("type Room = { id: string; name: string; capacity: number | null };",
    "type Room = { id: string; name: string; capacity: number | null; note?: string | null };")

# 2) state الجديد
rep("""  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => { if (open) { setRenaming(null); setNewName(""); } }, [open]);""",
    """  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  // السعة + الملاحظة — استقبال/مدير (السعة الفاضية = غير محددة والقاعة تفضل مستخدمة)
  const [capEdit, setCapEdit] = useState<{ id: string; capacity: string; note: string } | null>(null);

  useEffect(() => { if (open) { setRenaming(null); setNewName(""); setCapEdit(null); } }, [open]);""")

# 3) دالة حفظ السعة بعد renameRoom
anchor = """  async function deleteRoom(id: string, name: string) {"""
rep(anchor,
    """  async function saveCapacity() {
    if (!capEdit) return;
    const cap = capEdit.capacity.trim();
    const capacity = cap === "" ? null : Number(cap);
    if (cap !== "" && (!Number.isInteger(capacity) || (capacity as number) < 1 || (capacity as number) > 999)) {
      toast.error("السعة لازم رقم من 1 لـ 999 — أو فاضية = غير محددة.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/rooms", { method: "PATCH", body: { id: capEdit.id, capacity, note: capEdit.note.trim() || null } });
      toast.success(cap === "" ? "السعة بقت غير محددة — القاعة مستخدمة عادي." : "تم حفظ السعة والملاحظة.");
      setCapEdit(null);
      onChanged();
    } catch { /* toast */ } finally { setBusy(false); }
  }

""" + anchor)

# 4) الصف نفسه: نضيف فرع التحرير ونعرض السعة/الملاحظة + زرار السعة
old_item = """                  ) : (
                    <>
                      <span className="flex-1 font-extrabold text-sm">{r.name}</span>
                      <span className={cn("text-[10px] font-bold rounded-full px-2 py-0.5 nk-num", count > 0 ? "bg-muted" : "bg-muted/50 text-muted-foreground")}>
                        {count} حصة/أسبوع
                      </span>
                      <button onClick={() => setRenaming({ id: r.id, name: r.name })} disabled={busy}
                        className="w-9 h-9 rounded-lg hover:bg-muted grid place-items-center text-muted-foreground" aria-label="تعديل الاسم">
                        <Pencil className="w-4 h-4" />
                      </button>"""
new_item = """                  ) : capEdit?.id === r.id ? (
                    <div className="flex-1 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number" min={1} max={999}
                          placeholder="سعة القاعة (اختياري)"
                          className="h-9 w-28 rounded-lg border-2 border-input bg-card px-2 text-sm nk-num"
                          value={capEdit.capacity}
                          onChange={(e) => setCapEdit({ ...capEdit, capacity: e.target.value })}
                          disabled={busy}
                        />
                        <input
                          placeholder="ملاحظة — مثلاً: مكيف + بروجيكتور"
                          className="h-9 flex-1 rounded-lg border-2 border-input bg-card px-2 text-sm"
                          value={capEdit.note}
                          onChange={(e) => setCapEdit({ ...capEdit, note: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveCapacity(); } }}
                          disabled={busy}
                        />
                        <button onClick={saveCapacity} disabled={busy} className="h-9 w-9 rounded-lg nk-brand-bg text-white grid place-items-center" aria-label="حفظ السعة">
                          <Check className="w-4 h-4" />
                        </button>
                        <button onClick={() => setCapEdit(null)} disabled={busy} className="h-9 w-9 rounded-lg border border-border grid place-items-center text-muted-foreground" aria-label="إلغاء">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-[10px] text-muted-foreground">سيبة فاضية = سعة غير محددة (القاعة تفضل مستخدمة عادي).</p>
                    </div>
                  ) : (
                    <>
                      <div className="flex-1 min-w-0">
                        <div className="font-extrabold text-sm truncate">{r.name}</div>
                        <div className="text-[10px] text-muted-foreground nk-num">
                          {r.capacity != null ? `سعة ${r.capacity}` : "سعة غير محددة"}{r.note ? ` · ${r.note}` : ""}
                        </div>
                      </div>
                      <span className={cn("text-[10px] font-bold rounded-full px-2 py-0.5 nk-num", count > 0 ? "bg-muted" : "bg-muted/50 text-muted-foreground")}>
                        {count} حصة/أسبوع
                      </span>
                      <button onClick={() => setCapEdit({ id: r.id, capacity: r.capacity != null ? String(r.capacity) : "", note: r.note ?? "" })} disabled={busy}
                        className="w-9 h-9 rounded-lg hover:bg-muted grid place-items-center text-muted-foreground" aria-label="تعديل السعة والملاحظة">
                        <Users className="w-4 h-4" />
                      </button>
                      <button onClick={() => setRenaming({ id: r.id, name: r.name })} disabled={busy}
                        className="w-9 h-9 rounded-lg hover:bg-muted grid place-items-center text-muted-foreground" aria-label="تعديل الاسم">
                        <Pencil className="w-4 h-4" />
                      </button>"""
rep(old_item, new_item)

# 5) الفوتر: توضيح السعة
m = re.search(r"(تعديل الاسم بيتحدث في الجدول كله تلقائي\S*\.)", src)
if not m:
    sys.exit("FOOTER ANCHOR NOT FOUND")
src = src.replace(m.group(1),
    "تعديل الاسم (للمدير) بيتحدث في الجدول كله تلقائيًا. السعة اختيارية — لو حددتها، طلبات المدرسين هتتجابلها تحذير لما العدد المتوقع يتجاوزها.")

open(P, "w", encoding="utf-8").write(src)
print("PATCHED RoomsDialog OK")
