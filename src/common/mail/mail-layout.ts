/**
 * โครงอีเมล HTML ที่ใช้ร่วมกันทุกฉบับ: หัวสีหลัก + เนื้อหาพื้นขาว + ปุ่มกลาง
 * table layout + inline style เพราะ Gmail / Outlook รองรับ <style> ไม่ครบ
 * ปรับสี / ฟอนต์ของโปรเจกต์ที่ COLORS / FONT · ค่าที่มาจากผู้ใช้ต้องผ่าน escapeHtml ก่อนใส่ HTML
 */

export const COLORS = {
  primary: '#1f4e79',
  heading: '#111827',
  text: '#3f3f46',
  muted: '#71717a',
  border: '#e4e4e7',
  background: '#f4f4f5',
  surface: '#ffffff',
} as const;

const FONT =
  "'Noto Sans Thai','Sukhumvit Set','Leelawadee UI',Tahoma,'Segoe UI',Arial,sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type MailContent = { subject: string; html: string; text: string };

/**
 * ประกอบอีเมล 1 ฉบับ: หัวเรื่อง = หัวข้อ - ชื่อระบบ, text = เนื้อหาเดียวกันแบบไม่มี HTML
 * body เป็น HTML ที่ประกอบจาก helper ด้านล่าง (escape ค่าจากผู้ใช้แล้ว)
 */
export function composeMail(input: {
  appName: string;
  title: string;
  /** ข้อความสั้นที่ mail client แสดงต่อจากหัวเรื่องในกล่องจดหมาย */
  preheader: string;
  body: string[];
  text: string[];
}): MailContent {
  return {
    subject: `${input.title} - ${input.appName}`,
    html: renderLayout({
      appName: input.appName,
      preheader: input.preheader,
      body: [heading(input.title), ...input.body].join('\n'),
    }),
    text: [input.title, '', ...input.text, '', input.appName].join('\n'),
  };
}

function renderLayout(input: {
  appName: string;
  preheader: string;
  body: string;
}): string {
  const appName = escapeHtml(input.appName);
  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${appName}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.background};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.background};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background:${COLORS.surface};font-family:${FONT};color:${COLORS.text};">
        <tr>
          <td style="padding:20px 40px;background:${COLORS.primary};color:#ffffff;font-size:18px;font-weight:700;line-height:1.5;">${appName}</td>
        </tr>
        <tr>
          <td style="padding:40px 40px 44px 40px;font-size:16px;line-height:1.8;">
${input.body}
          </td>
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;font-family:${FONT};">
        <tr>
          <td style="padding:20px 8px 0 8px;text-align:center;font-size:12px;line-height:1.6;color:${COLORS.muted};">
            อีเมลนี้ส่งจาก ${appName} โดยอัตโนมัติ กรุณาอย่าตอบกลับ
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:0 0 24px 0;font-size:24px;line-height:1.5;font-weight:700;color:${COLORS.heading};">${escapeHtml(text)}</h1>`;
}

/** ย่อหน้า: หลายบรรทัดขึ้นบรรทัดใหม่ด้วย <br> (escape ค่าจากผู้ใช้ก่อนส่งเข้ามา) */
export function paragraph(...lines: string[]): string {
  return `<p style="margin:0 0 16px 0;font-size:16px;line-height:1.8;color:${COLORS.text};">${lines.join('<br>')}</p>`;
}

export function strong(html: string): string {
  return `<strong style="color:${COLORS.heading};">${html}</strong>`;
}

export function mutedNote(html: string): string {
  return `<p style="margin:16px 0 0 0;font-size:15px;line-height:1.7;color:${COLORS.muted};">${html}</p>`;
}

/** ปุ่มกลาง (ลิงก์ใน table ใช้ได้ทั้ง Outlook) */
export function button(href: string, label: string): string {
  const url = escapeHtml(href);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:32px auto 8px auto;">
  <tr>
    <td align="center" style="border-radius:10px;background:${COLORS.primary};">
      <a href="${url}" target="_blank" style="display:inline-block;padding:14px 40px;font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${escapeHtml(label)}</a>
    </td>
  </tr>
</table>`;
}

/** ลิงก์สำรองใต้ปุ่ม (บาง client บล็อกปุ่ม) */
export function fallbackLink(href: string): string {
  const url = escapeHtml(href);
  return mutedNote(
    `หากกดปุ่มไม่ได้ ให้คัดลอกลิงก์นี้ไปเปิดในเบราว์เซอร์<br><a href="${url}" target="_blank" style="color:${COLORS.primary};word-break:break-all;">${url}</a>`,
  );
}
