"""
一键运行并验证全部 11 章强化学习 Python 实现与核心收敛断言。
运行方式：
  /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/run_all.py
  或 uv run python code/run_all.py
"""

from __future__ import annotations

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ch01_bandits
import ch02_mdp_bellman
import ch03_dp
import ch04_mc_td
import ch05_sarsa_qlearning
import ch06_dqn
import ch07_pg_a2c
import ch08_ppo
import ch09_llm_ppo_rlhf
import ch10_dpo_variants
import ch11_grpo_rlvr


def main() -> None:
    t0 = time.time()
    print("开始校验全部 11 章强化学习代码实现与收敛指标...\n")

    # Ch 01
    r1 = ch01_bandits.run_experiment(n_steps=800, n_runs=40)
    assert r1["Thompson Sampling"]["final_regret"] < r1["Greedy (ε=0)"]["final_regret"]
    assert r1["UCB1 (c=1.0)"]["final_regret"] < r1["Greedy (ε=0)"]["final_regret"]
    print(f"[PASS] Ch01 多臂老虎机 | UCB 遗憾={r1['UCB1 (c=1.0)']['final_regret']:.1f}, TS 遗憾={r1['Thompson Sampling']['final_regret']:.1f}")

    # Ch 02
    r2 = ch02_mdp_bellman.run_experiment()
    assert r2["max_exact_diff"] < 1e-6 and r2["max_vq_diff"] < 1e-9
    print(f"[PASS] Ch02 MDP 与贝尔曼方程 | 解析解误差={r2['max_exact_diff']:.2e}")

    # Ch 03
    r3 = ch03_dp.run_experiment()
    assert r3["max_v_diff"] < 1e-6 and r3["same_policy"] and r3["start_value"] > 0.2
    print(f"[PASS] Ch03 动态规划 PI/VI | 两者策略一致={r3['same_policy']}, 起点 V*={r3['start_value']:.3f}")

    # Ch 04
    r4 = ch04_mc_td.run_experiment(n_episodes=100, n_runs=30)
    assert r4["td0_final_rmse"] < 0.12 and r4["mc_final_rmse"] < 0.15
    print(f"[PASS] Ch04 MC vs TD | TD(0) RMSE={r4['td0_final_rmse']:.4f}, MC RMSE={r4['mc_final_rmse']:.4f}")

    # Ch 05
    r5 = ch05_sarsa_qlearning.run_experiment()
    assert r5["sarsa_avg_row"] < r5["ql_avg_row"]
    print(f"[PASS] Ch05 悬崖漫步 | SARSA 平均行={r5['sarsa_avg_row']:.2f} (安全绕行), Q-Learning 平均行={r5['ql_avg_row']:.2f} (贴崖最短)")

    # Ch 06
    r6 = ch06_dqn.run_experiment()
    assert r6["final_avg"] > r6["early_avg"] + 50 and r6["final_avg"] > 100
    print(f"[PASS] Ch06 Double DQN | CartPole 回报 {r6['early_avg']:.1f} -> {r6['final_avg']:.1f}")

    # Ch 07
    r7 = ch07_pg_a2c.run_experiment()
    assert r7["final_avg"] > r7["early_avg"] + 50 and r7["final_avg"] > 100
    print(f"[PASS] Ch07 A2C + GAE | CartPole 回报 {r7['early_avg']:.1f} -> {r7['final_avg']:.1f}")

    # Ch 08
    r8 = ch08_ppo.run_experiment()
    assert r8["final_avg"] > r8["early_avg"] + 60 and r8["final_avg"] > 120
    print(f"[PASS] Ch08 PPO-Clip | CartPole 回报 {r8['early_avg']:.1f} -> {r8['final_avg']:.1f}")

    # Ch 09: Token 级 LLM PPO-RLHF
    r9 = ch09_llm_ppo_rlhf.run_experiment()
    assert r9["rm_accuracy"] > 0.85
    assert r9["ppo_rlhf"]["avg_oracle_score"] > r9["sft"]["avg_oracle_score"] + 1.0
    print(
        f"[PASS] Ch09 LLM PPO-RLHF | RM 准确率={r9['rm_accuracy']*100:.1f}%, 质量分 SFT={r9['sft']['avg_oracle_score']:.2f} -> PPO-RLHF={r9['ppo_rlhf']['avg_oracle_score']:.2f}"
    )

    # Ch 10: DPO / cDPO / RPO / SimPO
    r10 = ch10_dpo_variants.run_experiment()
    sft_sc = r10["SFT"]["avg_oracle_score"]
    for m_name in ["DPO", "cDPO", "DPO+NLL", "SimPO"]:
        assert r10[m_name]["avg_oracle_score"] > sft_sc + 1.0, f"{m_name} 未显著超越 SFT"
    print(
        f"[PASS] Ch10 DPO 家族 | SFT={sft_sc:.2f} -> DPO={r10['DPO']['avg_oracle_score']:.2f}, cDPO={r10['cDPO']['avg_oracle_score']:.2f}, DPO+NLL={r10['DPO+NLL']['avg_oracle_score']:.2f}, SimPO={r10['SimPO']['avg_oracle_score']:.2f}"
    )

    # Ch 11: GRPO + RLVR + Dynamic Sampling + Clip-Higher
    r11 = ch11_grpo_rlvr.run_experiment()
    assert r11["after"]["accuracy"] > 0.80 and r11["after"]["accuracy"] > r11["before"]["accuracy"] + 0.5
    print(
        f"[PASS] Ch11 GRPO + RLVR | 推理准确率 {r11['before']['accuracy']*100:.1f}% -> {r11['after']['accuracy']*100:.1f}% (格式率 {r11['after']['format_rate']*100:.1f}%, 跳过零方差组 {r11['skipped_zero_var']})"
    )

    print(f"\n全部 11 章算法验证通过！总耗时: {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
