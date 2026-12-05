// 从教务系统首页提取学生姓名。只用正则，不依赖 DOM。

const PATTERNS = [
  // 示例结构：<li class="user"></li><li><span>张三</span></li>
  /<li[^>]*class=["'][^"']*\buser\b[^"']*["'][^>]*>\s*<\/li>\s*<li[^>]*>\s*<span[^>]*>([^<]{2,20})<\/span>/i,
  // 退一步：欢迎语前紧邻的名字
  />\s*([\u4e00-\u9fa5·]{2,12})\s*<\/span>[\s\S]{0,120}?强智科技教务系统欢迎/i
];

// 菜单项 / 标题类文字，不能当成姓名。
const NOISE = ['密码', '注销', '退出', '登录', '首页', '设置', '中心', '课程', '成绩', '课表',
  '考试', '评价', '报名', '管理', '系统', '欢迎', '您', '我的', '消息', '通知', '学期'];

function isReasonableName(value) {
  if (!value) return false;
  if (!/^[\u4e00-\u9fa5·]{2,12}$/.test(value)) return false;
  return !NOISE.some(word => value.includes(word));
}

export function extractStudentName(html = '') {
  const text = String(html);
  for (const pattern of PATTERNS) {
    const match = text.match(pattern);
    const name = (match?.[1] || '').replace(/\s+/g, '').trim();
    if (isReasonableName(name)) return name;
  }
  return '';
}
