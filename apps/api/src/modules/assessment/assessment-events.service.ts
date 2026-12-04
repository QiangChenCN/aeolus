import { Injectable, MessageEvent } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Observable, Subject } from 'rxjs';
import { map } from 'rxjs/operators';

/** 考核看板「数据已更新」事件（跨实例发布时原样透传）。 */
export interface AssessmentUpdatedEvent {
  type: 'updated';
  date: string;
  at: number;
  source: string;
}

/**
 * 考核看板事件总线抽象。
 *
 * 业务代码只依赖本抽象类：取数完成 → emitUpdated(date)。
 * 当前部署是单实例，默认实现 InMemoryAssessmentEventBus 只用进程内 Subject 广播；
 * 未来若拆成多实例，新增一个 NATS/Redis 实现并在模块里替换 useClass 即可，
 * controller / auto-refresh 等调用方无需改动。
 *
 * 事件只是「可以回读了」的信号，不携带业务数据；前端收到后仍按自身 x-scope 拉数据。
 */
export abstract class AssessmentEventBus {
  protected readonly subject = new Subject<AssessmentUpdatedEvent>();
  readonly stream$ = this.subject.asObservable();

  /** 进程级实例 id：用于跨实例广播时过滤自己发出的回传。 */
  protected readonly instanceId = randomUUID();

  /** 业务唯一入口：本地立即广播，再交给子类向外部总线发布。 */
  emitUpdated(date: string): void {
    const event: AssessmentUpdatedEvent = {
      type: 'updated',
      date,
      at: Date.now(),
      source: this.instanceId,
    };
    this.subject.next(event);
    this.publish(event);
  }

  /** 子类实现跨实例发布；单实例实现为空操作，异步失败由子类自行吞掉/记录。 */
  protected abstract publish(event: AssessmentUpdatedEvent): void;

  /** 子类从外部总线收到事件后调用：忽略自己发出的回传，避免本地广播两次。 */
  protected deliver(event: AssessmentUpdatedEvent): void {
    if (event.source === this.instanceId) return;
    this.subject.next(event);
  }

  /** 转为 SSE 的 MessageEvent 流；不把 source 暴露给前端。 */
  toMessage(): Observable<MessageEvent> {
    return this.stream$.pipe(
      map(
        (p) =>
          ({
            data: JSON.stringify({ type: 'updated', date: p.date, at: p.at }),
          }) as MessageEvent,
      ),
    );
  }
}

/** 单实例默认实现：零新增组件，进程内秒级广播。 */
@Injectable()
export class InMemoryAssessmentEventBus extends AssessmentEventBus {
  protected publish(): void {
    // 单实例无需跨实例发布；多实例时替换模块中的 useClass 即可。
  }
}
