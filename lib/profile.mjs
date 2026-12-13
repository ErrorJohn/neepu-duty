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

// 班级形如“热动2512”“信安261”，也接受带“班”后缀的写法。
const CLASS_LIKE = /^[\u4e00-\u9fa5A-Za-z]{1,8}\d{2,4}班?$/;
const CLASS_KEYS = /^(?:bjmc|bjm|bj|classname|class_name|class|clazz|班级|班级名称)$/i;

export function isClassLike(value) {
  const text = String(value || '').trim();
  return Boolean(text) && CLASS_LIKE.test(text) && text.length <= 20;
}

// 融合门户 /api/user/info 之类的接口返回嵌套 JSON：按字段名找班级。
export function extractClassFromJson(payload) {
  let found = '';
  const visit = (node, key) => {
    if (found || node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (CLASS_KEYS.test(key) && isClassLike(node)) found = node.trim().replace(/班$/, '');
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) { if (found) return; visit(item, key); }
      return;
    }
    if (typeof node === 'object') {
      for (const [childKey, child] of Object.entries(node)) { if (found) return; visit(child, childKey); }
    }
  };
  visit(payload, '');
  return found;
}

// 从教务系统首页等处按“班级：xxx / 班级名称”取班级。
export function extractClassFromHtml(html = '') {
  const text = String(html || '').replace(/<[^>]*>/g, ' ');
  for (const match of text.matchAll(/(?:班级名称|班级)[:：]?\s*([^\s<>，,。;；、]{2,20})/g)) {
    const value = match[1].replace(/班$/, '').trim();
    if (isClassLike(value)) return value;
  }
  return '';
}
