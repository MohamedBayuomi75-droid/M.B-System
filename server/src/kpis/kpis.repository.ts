import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** 11.1: وقت الحساب من قاعدة البيانات (asOf واحد لكل الأرقام، بتوقيت القاهرة) */
@Injectable()
export class KpisRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  async clock(): Promise<{ asOf: string; today: string }> {
    const [r] = await this.ds.query(`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "asOf", to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS today`);
    return r;
  }
}
