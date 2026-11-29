import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

const messages = {
  en: {},
  ur: {
    'Home': 'ہوم',
    'My tasks': 'میرے کام',
    'Overview': 'جائزہ',
    'Announcements': 'اعلانات',
    'Security operations': 'سیکیورٹی آپریشنز',
    'Live recognition': 'لائیو شناخت',
    'Edge cameras': 'ایج کیمرے',
    'Image verification': 'تصویری تصدیق',
    'Security incidents': 'سیکیورٹی واقعات',
    'Activity log': 'سرگرمی لاگ',
    'Identity': 'شناخت',
    'Identity directory': 'شناختی فہرست',
    'Enroll identity': 'شناخت کا اندراج',
    'Bulk enrollment': 'اجتماعی اندراج',
    'Academics and quality': 'تعلیم اور معیار',
    'Attendance reports': 'حاضری رپورٹس',
    'Assessments': 'جائزے',
    'Department results': 'شعبہ کے نتائج',
    'Organization results': 'ادارے کے نتائج',
    'Outcome based education': 'نتائج پر مبنی تعلیم',
    'Administration': 'انتظامیہ',
    'Academic setup': 'تعلیمی ترتیب',
    'My teaching schedule': 'میرا تدریسی شیڈول',
    'Active institution': 'فعال ادارہ',
    'Institution operations': 'ادارے کے آپریشنز',
    'Sign out': 'سائن آؤٹ',
  },
};

const LocaleContext = createContext(null);

export function LocaleProvider({ children }) {
  const [locale, setLocale] = useState(() => localStorage.getItem('iridai-locale') || 'en');

  useEffect(() => {
    localStorage.setItem('iridai-locale', locale);
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ur' ? 'rtl' : 'ltr';
  }, [locale]);

  const value = useMemo(() => ({
    locale,
    setLocale,
    t: (message) => messages[locale]?.[message] || message,
  }), [locale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used within LocaleProvider');
  return value;
}
