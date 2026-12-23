import { canReviewLeaves } from './format'
import { accessibleTeamManagementTabs, canReadMembers, canReadOperationLogs } from './management-access'
import { attendanceAccess } from './schedule'
import type { User } from './types'

export interface Guide {
  id: string
  moduleCode?: string
  title: string
  path: string[]
  detail: string
  url?: string
  link?: string
}
export interface Chapter { title: string; items: Guide[] }
export interface TutorialModule { code: string; title: string }
export type TutorialStep = Guide & { code: string; moduleTitle: string }

// Only push non-tab pages so Back always returns to the same step of the tutorial.
export function manualChapters(user: User): Chapter[] {
  const observer = user.role === 'observer'
  const attendance = attendanceAccess(user)
  const hasTab = (id: string) => accessibleTeamManagementTabs(user).some(tab => tab.id === id)
  const basics: Guide[] = [
    { id: 'home', moduleCode: 'BASICS', title: '从主页看下一场安排', path: ['主页', '下一场安排'],
      detail: observer ? '参观者可以浏览队伍概况、日程和物资汇总。个人考勤、联系方式、借还记录和办理入口只对有权限的队员开放。'
        : '主页显示本学期出勤、未还借单和待审事项。点下一场安排可直接定位到对应日期。想看整周安排，再点一次选中的日期。' },
    ...(!observer ? [{ id: 'inbox', moduleCode: 'BASICS', title: '先处理消息与待办', path: ['主页', '消息'],
      detail: '红色数字代表未读消息。进入待办，点开对应事项办理审批或归还。标为已读只会清除未读标记，办理结果可在历史中查看。',
      url: '/pages/inbox/index' }] : []),
    { id: 'replay', moduleCode: 'BASICS', title: '按需重播新手教程', path: ['我的', '用户手册', '新手教程'],
      detail: '首次登录或改密后不会自动弹出教程。更换岗位后，从这里重新开始，即可查看当前权限对应的指引。' },
    { id: 'account', title: '修改密码和切换外观', path: ['我的', '界面皮肤 / 修改密码'],
      detail: '在「我的」切换赤旗纪实、晨曦方阵和日夜模式。自动模式默认在本机时间 06:00 和 18:00 切换，可由本队配置为按日出日落切换。皮肤与模式保存在本机。修改密码需要输入当前密码。' },
  ]
  if (observer) {
    return [{ title: '开始使用', items: basics }, { title: '参观指南', items: [
      { id: 'team', title: '查看队伍概况', path: ['我的', '队伍概况'], detail: '浏览队伍成员与中队、分队的公开信息。', url: '/pages/team/index' },
      { id: 'visit', title: '浏览训练和物资', path: ['训练 / 物资'], detail: '点训练页的日期筛选安排，切换到物资页可搜索名称并查看可用量和总量。' },
    ] }]
  }

  const daily: Guide[] = [
    { id: 'profile', moduleCode: 'SELF_SERVICE', title: '完善个人资料', path: ['我的', '个人资料'],
      detail: '点头像旁的个人资料，填写联系方式、住宿和服装尺码。手机和邮箱分别保存，书院选中后立即保存。',
      url: '/pages/profile/index' },
    { id: 'leave', moduleCode: 'SELF_SERVICE', title: '请假、撤回与销假', path: ['训练', '训练请假'],
      detail: '也可以从日程的训练详情申请本场请假。核对场次、类型和审批人后提交。打开申请记录，按当前状态撤回或申请销假。',
      url: '/pages/leave/index' },
    { id: 'score', moduleCode: 'SELF_SERVICE', title: '查个人考勤与任务', path: ['我的', '志愿计分', '我的考勤'],
      detail: '查看本学期出勤分布、每月记录和本人任务安排。任务以负责人最近保存的名单为准，其他计分栏目按权限开放。',
      url: '/pages/scoring/index?tab=attendance' },
    { id: 'annual-review', title: '翻看我的年度回顾', path: ['我的', '年度回顾'],
      detail: '点年份切换自然年，左右滑动翻页，也可以从目录直接跳转。系统按你的账号和职务开放章节。照片仅在翻到对应页面时加载。',
      url: '/pages/annual-review/index' },
    { id: 'borrow', moduleCode: 'SELF_SERVICE', title: '借用和归还物资', path: ['物资', '借还记录'],
      detail: '先查规格和可用数量，再申请借用。归还时在借单中填写本次归还数量。已有归还申请时，先查看办理进度。',
      url: '/pages/asset-records/index?tab=loans' },
    { id: 'squad', moduleCode: 'SQUAD_MEMBER', title: '加入或退出分队', path: ['我的', '我的分队'],
      detail: '查看当前归属，按开放范围申请加入或退出分队。申请尚未处理时可撤回。如有多个管理栏目，先进入队伍管理。',
      url: hasTab('squads') ? '/pages/team-management/index?tab=squads' : '' },
  ]
  const management: Guide[] = [
    { id: 'publish', moduleCode: 'TRAINING_MANAGEMENT', title: '发布训练和任务', path: ['训练', '新建训练 / 新建任务'],
      detail: '按身份和日期核对训练时段。大、小任务都要选人，搜索或筛选不会清空已选名单。预览同一集合时间的冲突和转入人员，再确认发布。',
      url: attendance.write ? '/pages/publish/index?kind=TASK' : '', link: '新建任务' },
    { id: 'training-roster', moduleCode: 'TRAINING_MANAGEMENT', title: '调整本场参训人员', path: ['训练考勤', '场次详情', '调整人员'],
      detail: '小训练、大训练和特殊训练均可在关闭前由整场负责人调整。单场可从发布结果或日程详情进入，批量排期点「查看考勤与逐场调整人员」后按日期和时间选一场。先保存或撤销考勤修改，已有考勤或关联请假的队员须保留。',
      url: attendance.write ? '/pages/attendance-manage/index?kind=TRAINING' : '', link: '训练考勤' },
    { id: 'training-impact', moduleCode: 'TRAINING_MANAGEMENT', title: '核对参训身份、冲突和请假', path: ['调整人员', '预览变动', '确认保存'],
      detail: '保留 1 至 500 人。新增队员须符合本场参训身份，集合时间相同的任务或同级训练会阻止加入。普通训练转入备赛训练时，核对原场次及随人转入的请假。保存只更新这一场的名单，不改变中队、备赛小组或同批其他场次，也不会自动发邮件。' },
    { id: 'roster', moduleCode: 'TRAINING_MANAGEMENT', title: '调整已发布任务的人员', path: ['任务考勤', '场次详情', '调整人员'],
      detail: '发布结果和日程详情也能进入。整场负责人可在任务关闭前增减人员，名单须保留 1 至 500 人。先保存或撤销考勤修改。已有考勤或关联请假的队员须保留，同一时间有任务冲突的队员不可选。',
      url: attendance.write ? '/pages/attendance-manage/index?kind=TASK' : '', link: '任务考勤' },
    { id: 'impact', moduleCode: 'TRAINING_MANAGEMENT', title: '核对转入、移出与请假', path: ['调整人员', '预览变动', '确认保存'],
      detail: '核对新增和移出人员、转入来源及关联请假。转入的请假保留审批状态，按本任务规则计分。移出不会恢复旧训练。若名单或排期变化，请重新读取并核对。保存不会发邮件，需要时请另行发送场次提醒。' },
    { id: 'attendance', moduleCode: 'TRAINING_MANAGEMENT', title: '登记考勤与复核', path: ['训练', '场次考勤'],
      detail: '按训练或任务选择场次，点队员登记状态，核对后保存。分队长仅可登记授权范围内的队员。任务自动关闭时，系统按最新名单将未登记者补为正常出勤。已封账场次只读，手动封账在网页版办理。',
      url: attendance.read ? '/pages/attendance-manage/index' : '' },
    { id: 'leave-review', moduleCode: 'LEAVE_APPROVAL', title: '审批请假和销假', path: ['训练', '训练请假', '待我审批'],
      detail: '核对队员、场次和申请理由。请假与销假分别审批，驳回时按提示填写说明。',
      url: canReviewLeaves(user) ? '/pages/leave/index?tab=review' : '' },
    { id: 'review', moduleCode: 'UNIFORM_REVIEW', title: '审核借用与归还申请', path: ['物资', '待办理'],
      detail: '分别核对借用和归还申请中的人员、规格和数量。借用审批通过后，还需由有权限的人员办理出库。',
      url: user.capabilities.includes('asset.uniform.review') ? '/pages/asset-records/index?tab=review' : '' },
    { id: 'dispatch', moduleCode: 'UNIFORM_DISPATCH', title: '核对实际出库', path: ['物资', '待办理'],
      detail: '找到已批准的申请，确认领用资格及实际交接数量后再登记出库。倒计时内可以撤销。',
      url: user.capabilities.includes('asset.uniform.dispatch') ? '/pages/asset-records/index?tab=review' : '' },
    { id: 'inventory', moduleCode: 'INVENTORY_MANAGEMENT', title: '核对库存与入库', path: ['物资', '借还记录'],
      detail: '搜索物资并展开规格查看库存。收到归还物品后，按权限核对完好数量并入库。损坏、遗失及库存规则请在网页版处理。' },
    { id: 'publicity', moduleCode: 'PUBLICITY_ASSETS', title: '经办活动物资', path: ['物资', '规格详情'],
      detail: '先核对物资规格、可用量及借用范围。活动物资的直接借出、消耗和归还登记请在网页版办理。' },
  ]
  const organization: Guide[] = [
    { id: 'captain', moduleCode: 'SQUAD_CAPTAIN', title: '管理分队成员', path: ['我的', '分队管理'],
      detail: '在授权分队核对成员及加入、退出申请。若有多个管理栏目，先进入队伍管理。',
      url: hasTab('squads') ? '/pages/team-management/index?tab=squads' : '' },
    { id: 'members', moduleCode: 'MEMBER_MANAGEMENT', title: '维护队员档案', path: ['我的', '队员管理'],
      detail: '搜索账号后核对个人信息、学期归属和职务。导入花名册与重置密码请在网页版办理。',
      url: canReadMembers(user) ? '/pages/member-admin/index' : '' },
    { id: 'organization', moduleCode: 'ORGANIZATION_MANAGEMENT', title: '核对中队和职务', path: ['我的', '队伍管理', '中队管理'],
      detail: '只有一个栏目时可直接点中队管理。编辑时先核对完整名单。部门与任职由获授权人员在开发者中心维护。',
      url: hasTab('squadrons') ? '/pages/team-management/index?tab=squadrons' : '' },
    { id: 'reports', moduleCode: 'REPORT_EXPORT', title: '复核统计与导出', path: ['我的', '志愿计分'],
      detail: '核对学期、身份和任务类型后查看权限范围内的统计。批量报表和按版本导出请在网页版办理。', url: '/pages/scoring/index' },
    { id: 'semester', moduleCode: 'SEMESTER_MANAGEMENT', title: '学期结算与换届', path: ['我的', '系统设置', '学期档案'],
      detail: '分别复核未封账的训练和任务，并检查志愿时长与计分规则。当前学期结算后才能启用下一学期，完整换届编排请用网页版。',
      url: user.role === 'admin' ? '/pages/system-settings/index' : '' },
    { id: 'audit', moduleCode: 'AUDIT_REVIEW', title: '查找操作日志', path: ['我的', '开发者中心', '操作日志'],
      detail: '选择考勤模块查看「调整训练人员」「调整任务人员」等记录，点开长摘要可查看完整内容。',
      url: canReadOperationLogs(user) ? '/pages/developer/index?tab=logs' : '' },
  ]
  return [{ title: '开始使用', items: basics }, { title: '队员日常', items: daily },
    { title: '日常管理', items: management }, { title: '组织学期', items: organization }]
}

export function tutorialSteps(chapters: Chapter[], modules: TutorialModule[], user: User): TutorialStep[] {
  const items = chapters.flatMap(chapter => chapter.items)
  const result: TutorialStep[] = []
  const seen = new Set<string>()
  for (const { code, title } of modules) {
    if (seen.has(code) || (user.role === 'observer' && code !== 'BASICS')) continue
    seen.add(code)
    for (const item of items) {
      if (item.moduleCode !== code) continue
      if (code === 'TRAINING_MANAGEMENT' && !attendanceAccess(user).write && item.id !== 'attendance') continue
      result.push({ ...item, code, moduleTitle: title })
    }
  }
  return result
}
