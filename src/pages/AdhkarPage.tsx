import React, { useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, RotateCcw } from 'lucide-react';

type Dhikr = { id: string; text: string; count: number; note?: string };
const GROUPS: { id: string; label: string; source: string; items: Dhikr[] }[] = [
  {
    id: 'morning',
    label: 'أذكار الصباح',
    source: 'تُقرأ في الصباح',
    items: [
      { id: 'm1', text: 'أصبحنا وأصبح الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير. رب أسألك خير ما في هذا اليوم وخير ما بعده، وأعوذ بك من شر ما في هذا اليوم وشر ما بعده.', count: 1 },
      { id: 'm2', text: 'اللهم بك أصبحنا، وبك أمسينا، وبك نحيا، وبك نموت، وإليك النشور.', count: 1 },
      { id: 'm3', text: 'رضيت بالله رباً، وبالإسلام ديناً، وبمحمد ﷺ نبياً.', count: 3 },
      { id: 'm4', text: 'سبحان الله وبحمده.', count: 100 },
      { id: 'm5', text: 'أستغفر الله وأتوب إليه.', count: 100 },
      { id: 'm6', text: 'اللهم صل وسلم على نبينا محمد.', count: 10 },
      { id: 'm7', text: 'قل هو الله أحد، وقل أعوذ برب الفلق، وقل أعوذ برب الناس.', count: 3, note: 'تُقرأ السور الثلاث كل سورة ثلاث مرات.' },
    ],
  },
  {
    id: 'evening',
    label: 'أذكار المساء',
    source: 'تُقرأ في المساء',
    items: [
      { id: 'e1', text: 'أمسينا وأمسى الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير. رب أسألك خير ما في هذه الليلة وخير ما بعدها، وأعوذ بك من شر ما في هذه الليلة وشر ما بعدها.', count: 1 },
      { id: 'e2', text: 'اللهم بك أمسينا، وبك أصبحنا، وبك نحيا، وبك نموت، وإليك المصير.', count: 1 },
      { id: 'e3', text: 'رضيت بالله رباً، وبالإسلام ديناً، وبمحمد ﷺ نبياً.', count: 3 },
      { id: 'e4', text: 'سبحان الله وبحمده.', count: 100 },
      { id: 'e5', text: 'أعوذ بكلمات الله التامات من شر ما خلق.', count: 3 },
      { id: 'e6', text: 'قل هو الله أحد، وقل أعوذ برب الفلق، وقل أعوذ برب الناس.', count: 3, note: 'تُقرأ السور الثلاث كل سورة ثلاث مرات.' },
    ],
  },
  {
    id: 'prayer',
    label: 'بعد الصلاة',
    source: 'بعد الصلوات المفروضة',
    items: [
      { id: 'p1', text: 'أستغفر الله.', count: 3 },
      { id: 'p2', text: 'اللهم أنت السلام ومنك السلام، تباركت يا ذا الجلال والإكرام.', count: 1 },
      { id: 'p3', text: 'سبحان الله.', count: 33 },
      { id: 'p4', text: 'الحمد لله.', count: 33 },
      { id: 'p5', text: 'الله أكبر.', count: 34 },
      { id: 'p6', text: 'لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير.', count: 1 },
    ],
  },
  {
    id: 'general',
    label: 'ذكر عام',
    source: 'في أي وقت',
    items: [
      { id: 'g1', text: 'لا حول ولا قوة إلا بالله.', count: 1 },
      { id: 'g2', text: 'سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر.', count: 1 },
      { id: 'g3', text: 'اللهم اغفر لي وارحمني واهدني وعافني وارزقني.', count: 1 },
      { id: 'g4', text: 'اللهم صل وسلم على نبينا محمد.', count: 1 },
    ],
  },
];

export function AdhkarPage() {
  const [groupId, setGroupId] = useState('morning');
  const [progress, setProgress] = useState<Record<string, number>>({});
  const group = useMemo(() => GROUPS.find((g) => g.id === groupId) || GROUPS[0], [groupId]);
  const done = group.items.filter((item) => (progress[item.id] || 0) >= item.count).length;
  const total = group.items.length;

  const increment = (item: Dhikr) => {
    setProgress((prev) => ({ ...prev, [item.id]: Math.min(item.count, (prev[item.id] || 0) + 1) }));
  };
  const reset = () => setProgress((prev) => {
    const next = { ...prev };
    group.items.forEach((item) => { delete next[item.id]; });
    return next;
  });

  return (
    <div dir="rtl" className="space-y-4 max-w-4xl mx-auto">
      <div className="rounded-2xl bg-gradient-to-l from-emerald-700 to-teal-600 text-white p-5 sm:p-6">
        <div className="flex items-center gap-2 text-emerald-100 text-xs font-bold"><BookOpen className="w-4 h-4" /> مساحة مشتركة لجميع الموظفين</div>
        <h1 className="text-2xl font-black mt-2">الأذكار اليومية</h1>
        <p className="text-sm text-emerald-50 mt-1">تذكير بالذكر أثناء يوم العمل، ويمكن لكل موظف متابعة العدد على جهازه.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {GROUPS.map((g) => (
          <button key={g.id} type="button" onClick={() => setGroupId(g.id)} className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition ${groupId === g.id ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white dark:bg-[#0f172a] border-slate-200 dark:border-slate-700'}`}>
            {g.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex items-center justify-between gap-3">
          <div><h2 className="font-black">{group.label}</h2><p className="text-xs text-slate-500 mt-1">{group.source}</p></div>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-rose-500"><RotateCcw className="w-3.5 h-3.5" /> تصفير العد</button>
        </div>
        <div className="mt-3 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-emerald-500 transition-all" style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
        <div className="text-[11px] text-slate-500 mt-1">{done} من {total} أذكار مكتملة</div>
      </div>

      <div className="space-y-3">
        {group.items.map((item) => {
          const count = progress[item.id] || 0;
          const complete = count >= item.count;
          return (
            <article key={item.id} className={`rounded-2xl border p-4 sm:p-5 transition ${complete ? 'border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-800' : 'border-slate-200 bg-white dark:bg-[#0f172a] dark:border-slate-800'}`}>
              <p className="text-base sm:text-lg leading-8 font-semibold">{item.text}</p>
              {item.note && <p className="text-xs text-slate-500 mt-2">{item.note}</p>}
              <div className="flex items-center justify-between gap-3 mt-4">
                <span className="text-xs font-bold text-slate-500">التكرار: {count} / {item.count}</span>
                <button type="button" disabled={complete} onClick={() => increment(item)} className="min-w-24 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-100 disabled:text-emerald-700 dark:disabled:bg-emerald-950 dark:disabled:text-emerald-300 text-white text-xs font-black">
                  {complete ? <><CheckCircle2 className="w-4 h-4" /> اكتمل</> : 'سبّح +1'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="text-[10px] leading-5 text-slate-500">تنبيه: هذه قائمة مختصرة للتذكير وليست بديلاً عن مراجعة الأذكار وألفاظها من كتب السنة المعتمدة. عدّاد التكرار محلي على الجهاز ولا يشارك بيانات الموظفين مع بعضهم.</p>
    </div>
  );
}
