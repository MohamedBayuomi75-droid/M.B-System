/** مفتاح بحث من غير فرق في الهمزات والتاء المربوطة والياء والتشكيل، وبالأرقام العربي أو الإنجليزي */
export const searchKey = (s: string) => s.toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
