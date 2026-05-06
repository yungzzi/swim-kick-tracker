import json
import datetime
import os

# 数据存储文件
DATA_FILE = "swim_data.json"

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
    """保存数据到本地文件"""
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

def add_log(data, operation, change_value, new_total):
    """添加操作日志（带时间戳）"""
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log = {
        "time": now,
        "operation": operation,
        "change_value": change_value,
        "total_after": new_total
    }
    data["logs"].append(log)

def set_initial_distance(data):
    """首次运行：设置初始总距离"""
    while True:
        try:
            distance = float(input("🏊‍♂️ 首次使用，请输入已累计打腿总距离（米）："))
            data["total_distance"] = distance
            data["first_run"] = False
            add_log(data, "首次设置初始距离", distance, distance)
            save_data(data)
            print(f"✅ 设置成功！当前累计打腿：{distance} 米")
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
            # 处理无符号数字（默认正数）
            if user_input.lstrip('-').isdigit() or '.' in user_input.lstrip('-'):
                change = float(user_input)
            else:
                print("❌ 输入格式错误，请输入数字！")
                continue

            # 计算新总距离
            old_total = data["total_distance"]
            new_total = old_total + change
            data["total_distance"] = new_total

            # 记录日志
            op = f"本次打腿增减"
            add_log(data, op, change, new_total)
            save_data(data)

            print(f"✅ 操作成功！")
            print(f"📊 原累计：{old_total} 米 | 本次变动：{change} 米 | 新累计：{new_total} 米")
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
        print(f"{idx:2d}. {time} | {op} | 变动：{change} 米 | 累计：{total} 米")
    print("="*50)

def modify_total_distance(data):
    """手动修改总打腿距离"""
    while True:
        try:
            new_total = float(input(f"\n当前累计：{data['total_distance']} 米\n请输入新的总距离（米）："))
            old_total = data["total_distance"]
            data["total_distance"] = new_total
            add_log(data, "手动修改总距离", new_total - old_total, new_total)
            save_data(data)
            print(f"✅ 修改成功！新累计打腿：{new_total} 米")
            break
        except ValueError:
            print("❌ 输入错误，请输入数字！")

def main():
    """主程序"""
    print("🏊‍♂️ 自由泳打腿里程记录器")
    print("="*30)
    
    data = load_data()
    
    # 首次运行
    if data["first_run"]:
        set_initial_distance(data)
    
    # 主菜单循环
    while True:
        print(f"\n📊 当前累计打腿总距离：{data['total_distance']} 米")
        print("="*30)
        print("1️⃣ 录入本次打腿距离")
        print("2️⃣ 查看历史操作记录")
        print("3️⃣ 修改累计总距离")
        print("4️⃣ 退出程序")
        
        choice = input("\n请选择操作（1-4）：").strip()
        
        if choice == "1":
            input_distance(data)
        elif choice == "2":
            show_logs(data)
        elif choice == "3":
            modify_total_distance(data)
        elif choice == "4":
            print("\n👋 感谢使用，下次再见！")
            break
        else:
            print("❌ 无效选择，请输入1-4！")

if __name__ == "__main__":
    main()
