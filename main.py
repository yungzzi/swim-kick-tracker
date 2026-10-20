"""旧命令行版：使用独立 JSON 数据，仅供历史参考；当前入口见 README.md。"""
import json
import datetime
import os

# 数据存储文件
DATA_FILE = "swim_data.json"
# 可读文本日志文件
TXT_LOG_FILE = "打腿记录日志.txt"

def load_data():
    """加载本地数据，无文件则返回空数据"""
    if not os.path.exists(DATA_FILE):
        return {
            "total_distance": 0,
            "first_run": True,
            "logs": []
        }
    try:
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except:
        return {
            "total_distance": 0,
            "first_run": True,
            "logs": []
        }

def save_data(data):
    """保存数据到本地JSON文件"""
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

def write_txt_log(log_content):
    """追加写入可读TXT日志"""
    with open(TXT_LOG_FILE, "a", encoding="utf-8") as f:
        f.write(log_content + "\n")

def clear_txt_log():
    """清空TXT日志文件"""
    with open(TXT_LOG_FILE, "w", encoding="utf-8") as f:
        f.write("🏊‍♂️ 自由泳打腿记录日志（清空重建）\n")
        f.write("="*50 + "\n")

def add_log(data, operation, change_value, new_total):
    """添加操作日志（同步写入JSON和TXT）"""
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    # JSON日志
    log = {
        "time": now,
        "operation": operation,
        "change_value": change_value,
        "total_after": new_total
    }
    data["logs"].append(log)
    # TXT格式化日志（超高可读性）
    txt_content = f"[{now}] | 操作：{operation} | 变动：{change_value:.2f}米 | 累计：{new_total:.2f}米"
    write_txt_log(txt_content)

def set_initial_distance(data):
    """首次运行：设置初始总距离"""
    while True:
        try:
            distance = float(input("🏊‍♂️ 首次使用，请输入已累计打腿总距离（米）："))
            data["total_distance"] = distance
            data["first_run"] = False
            add_log(data, "首次设置初始距离", distance, distance)
            save_data(data)
            print(f"✅ 设置成功！当前累计打腿：{distance:.2f} 米")
            break
        except ValueError:
            print("❌ 输入错误，请输入数字！")

def input_distance(data):
    """录入本次打腿距离（支持正负，无符号默认正）"""
    while True:
        user_input = input("\n请输入本次打腿距离（米，可输正负，直接回车返回）：").strip()
        if not user_input:
            return
        
        try:
            change = float(user_input)
            old_total = data["total_distance"]
            new_total = old_total + change
            data["total_distance"] = new_total

            add_log(data, "录入本次打腿距离", change, new_total)
            save_data(data)

            print(f"✅ 操作成功！")
            print(f"📊 原累计：{old_total:.2f} 米 | 本次变动：{change:.2f} 米 | 新累计：{new_total:.2f} 米")
            break
        except ValueError:
            print("❌ 输入错误，请输入有效数字！")

def show_logs(data):
    """查看历史操作记录"""
    logs = data["logs"]
    if not logs:
        print("\n📜 暂无操作记录！")
        return

    print("\n" + "="*50)
    print("📜 自由泳打腿历史记录")
    print("="*50)
    for idx, log in enumerate(logs, 1):
        time = log["time"]
        op = log["operation"]
        change = log["change_value"]
        total = log["total_after"]
        print(f"{idx:2d}. {time} | {op} | 变动：{change:.2f} 米 | 累计：{total:.2f} 米")
    print("="*50)

def modify_total_distance(data):
    """手动修改总打腿距离"""
    while True:
        try:
            new_total = float(input(f"\n当前累计：{data['total_distance']:.2f} 米\n请输入新的总距离（米）："))
            old_total = data["total_distance"]
            data["total_distance"] = new_total
            add_log(data, "手动修改总距离", new_total - old_total, new_total)
            save_data(data)
            print(f"✅ 修改成功！新累计打腿：{new_total:.2f} 米")
            break
        except ValueError:
            print("❌ 输入错误，请输入数字！")

def undo_last_operation(data):
    """撤销最后一次操作（回滚数据+删除日志）"""
    logs = data["logs"]
    if len(logs) <= 1:
        print("\n❌ 无可撤销操作！（首次设置记录无法撤销）")
        return
    
    # 获取最后一条日志并回滚
    last_log = logs[-2]  # 取上一条有效记录
    data["total_distance"] = last_log["total_after"]
    # 删除最后一条日志
    removed_log = logs.pop()
    save_data(data)
    
    # 清空并重写TXT日志（保证同步）
    clear_txt_log()
    for log in data["logs"]:
        txt_content = f"[{log['time']}] | 操作：{log['operation']} | 变动：{log['change_value']:.2f}米 | 累计：{log['total_after']:.2f}米"
        write_txt_log(txt_content)
    
    print(f"\n✅ 撤销成功！")
    print(f"已回滚至：{last_log['total_after']:.2f} 米")
    print(f"撤销的操作：{removed_log['operation']}")

def clear_all_data(data):
    """清除所有数据（双重确认）"""
    print("\n⚠️  危险操作：清除所有记录（总距离+历史日志）")
    confirm1 = input("请输入【确认清空】继续：").strip()
    if confirm1 != "确认清空":
        print("❌ 已取消清空操作")
        return
    
    confirm2 = input("二次确认：是否永久删除所有数据？(y/n)：").strip().lower()
    if confirm2 == "y":
        # 彻底重置为初始状态（修复点）
        data["total_distance"] = 0
        data["first_run"] = True
        data["logs"] = []
        save_data(data)
        clear_txt_log()
        print("\n🗑️  所有数据已清空！请重启程序，即可回到首次使用设置界面~")
    else:
        print("❌ 已取消清空操作")

def main():
    """主程序"""
    print("🏊‍♂️ 自由泳打腿里程记录器 V2.0（升级版）")
    print("="*40)
    
    data = load_data()
    
    # 首次运行
    if data["first_run"]:
        set_initial_distance(data)
    
    # 主菜单循环
    while True:
        print(f"\n📊 当前累计打腿总距离：{data['total_distance']:.2f} 米")
        print("="*40)
        print("1️⃣ 录入本次打腿距离")
        print("2️⃣ 查看历史操作记录")
        print("3️⃣ 修改累计总距离")
        print("4️⃣ 撤销上次操作")
        print("5️⃣ 清除所有数据记录")
        print("6️⃣ 退出程序")
        
        choice = input("\n请选择操作（1-6）：").strip()
        
        if choice == "1":
            input_distance(data)
        elif choice == "2":
            show_logs(data)
        elif choice == "3":
            modify_total_distance(data)
        elif choice == "4":
            undo_last_operation(data)
        elif choice == "5":
            clear_all_data(data)
        elif choice == "6":
            print("\n👋 加油训练！下次再见！")
            break
        else:
            print("❌ 无效选择，请输入1-6！")

if __name__ == "__main__":
    main()
