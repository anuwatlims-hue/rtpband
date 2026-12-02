# rtpband — เว็บไซต์ดุริยางค์ตำรวจ

เว็บแสดงผลงาน กิจกรรม ภาพนิ่ง และวิดีโอของ [ดุริยางค์ตำรวจ](https://www.facebook.com/ThaiPoliceBand/) (Vite + TypeScript ไม่ใช้ framework, JS+CSS ราว 9 KB gzip)

## คำสั่ง

```bash
npm install
npm run dev        # เปิดเครื่องพัฒนา
npm test           # รันชุดทดสอบ
npm run build      # typecheck + build ไปที่ dist/
npm run preview    # ดูผล build
```

## การเพิ่ม/แก้ไขเนื้อหา

เนื้อหาทั้งหมดอยู่ใน `src/data/content.ts`

- **กิจกรรม** (`activities`): ใส่ชื่อ วันที่ (`YYYY-MM-DD`) สถานที่ หมวด (`ceremony`, `concert`, `community`, `education`) รูป และลิงก์โพสต์ Facebook ต้นทาง — เรียงจากใหม่ไปเก่าอัตโนมัติ
- **ภาพนิ่ง** (`photos`): วางไฟล์ภาพไว้ที่ `public/media/` แล้วอ้างอิงเป็น `/media/ชื่อไฟล์.jpg` (แนะนำ WebP/JPEG กว้างไม่เกิน 1600px)
- **วิดีโอ** (`videos`): ใส่ลิงก์วิดีโอ Facebook (`/videos/…`, `/reel/…`, `fb.watch`), YouTube หรือไฟล์ `.mp4/.webm` พร้อมภาพปก — ตัวเล่นจะโหลดเมื่อผู้ใช้กดเล่นเท่านั้น เพื่อให้หน้าเว็บโหลดเร็ว

ส่วน "ข่าวล่าสุดจาก Facebook" ใช้แบบผสม: `featuredFacebookPosts` ใน `src/data/content.ts` ฝังโพสต์สาธารณะที่เลือกไว้ด้านบนผ่าน Facebook Embedded Post ซึ่งรองรับข้อความ ภาพ และวิดีโอ ส่วนด้านล่างยังคงดึงฟีดสดผ่าน Facebook Page Plugin แบบเดิม หากต้องการเพิ่มหรือเปลี่ยนโพสต์ ให้แก้ `id`, `url`, `title`, `date` และ `embedHeight` ของแต่ละรายการ ฟีดด้านล่างอัปเดตตามเพจอัตโนมัติเมื่อ Facebook อนุญาตให้แสดง

บนหน้าจอมือถือ เว็บไซต์ใช้ `mobileImage`, `mobileAlt` และ `kind` สร้างการ์ดข่าวจากไฟล์ใน `public/media/` แล้วเปิดโพสต์ใน Facebook เมื่อแตะ เพื่อหลีกเลี่ยง `ERR_BLOCKED_BY_RESPONSE` จากเบราว์เซอร์มือถือ ส่วน Facebook iframe และ Page Plugin จะโหลดเฉพาะหน้าจอที่กว้างกว่า 700px

> Facebook ไม่อนุญาตให้ดึงข้อมูลอัตโนมัติ ภาพใน `public/media/` ตอนนี้เป็นภาพประกอบชั่วคราว ควรแทนที่ด้วยภาพจริงจากเพจ (ที่หน่วยงานมีสิทธิ์ใช้)

### YouTube refresh and fallback

The Pages build refreshes the three video cards using the verified channel ID.
It tries RSS first, then the channel's Videos tab. A refresh replaces the cards
only after all three local JPEGs have been downloaded. If YouTube is unavailable,
the build uses the latest complete cached snapshot, or the three cards and
images shipped in this repository if the cache is cold or incomplete. The
bundled snapshot comes from the last successful public build on December 1,
2026 at 22:30 UTC. An upstream outage does not stop the rest of the site build.

Run `npm test` for the refresh and outage checks. To update the bundled snapshot
intentionally, run `node scripts/youtube-feed.mjs` and review the three cards in
`src/data/youtube-feed.json` and their corresponding files under `public/media`.
Do not replace the seed with an incomplete result.
