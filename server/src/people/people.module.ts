import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { Module } from '@nestjs/common';
import { DataModule } from '../data/data.module';
import { LeavesModule } from '../leaves/leaves.module';
import { DriversController, EmployeeDepartmentsController, EmployeesController, JobTitlesController, SupervisorsController } from './people.controller';
import { PeopleRepository } from './people.repository';
import { PeopleService } from './people.service';

/** 8.2.4 (DEC-0123) و8.3.4 (DEC-0125): المشرفين والسواقين والموظفين — القراية من legacy_records، والكتابة عبر DataService.sync (معاملة واحدة، بنفس الصلاحيات وحماية الأجور) */
@Module({ imports: [DataModule, LeavesModule, CustomFieldsModule], controllers: [SupervisorsController, DriversController, EmployeesController, EmployeeDepartmentsController, JobTitlesController], providers: [PeopleService, PeopleRepository], exports: [PeopleService] })
export class PeopleModule {}
